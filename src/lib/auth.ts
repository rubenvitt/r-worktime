import { PrismaAdapter } from "@auth/prisma-adapter";
import type { User } from "@prisma/client";
import bcrypt from "bcryptjs";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "@/lib/auth.config";
import { prisma } from "@/lib/prisma";
import { clientIp, failureLimiter } from "@/lib/rate-limit";

// Öffentlich erreichbar: höchstens 10 Fehlversuche je E-Mail und IP und 50
// je E-Mail pro Viertelstunde. Ein Erfolg setzt zurück; wer nur die Adresse
// kennt, sperrt den Nutzer so nicht gleich aus.
const WINDOW = 15 * 60 * 1000;
const perIp = failureLimiter({ windowMs: WINDOW, max: 10 });
const perAccount = failureLimiter({ windowMs: WINDOW, max: 50 });

export const { auth, handlers, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }
        const email = String(credentials.email).toLowerCase();
        const key = `${email}|${clientIp(request)}`;
        if (perIp.blocked(key) || perAccount.blocked(email)) return null;
        // Vor jedem await zählen: Parallele Versuche umgehen die Grenze sonst
        perIp.fail(key);
        perAccount.fail(email);

        const user = await prisma.user.findUnique({
          where: {
            email: credentials.email as string,
          },
        });

        if (!user?.password) {
          return null;
        }

        const isPasswordValid = await bcrypt.compare(
          credentials.password as string,
          user.password,
        );

        if (!isPasswordValid) {
          return null;
        }
        perIp.reset(key);
        perAccount.reset(email);

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as User).role;
      }
      return token;
    },
  },
});
