import { PrismaAdapter } from "@auth/prisma-adapter";
import type { User } from "@prisma/client";
import bcrypt from "bcryptjs";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "@/lib/auth.config";
import { prisma } from "@/lib/prisma";
import { clientIp, failureLimiter } from "@/lib/rate-limit";

// Öffentlich erreichbar: höchstens 10 Fehlversuche je E-Mail und IP pro
// Viertelstunde. Nur Fehlversuche zählen, sonst sperrt jeder, der die
// Adresse kennt, den Nutzer aus.
const loginFailures = failureLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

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
        const key = `${String(credentials.email).toLowerCase()}|${clientIp(request)}`;
        if (loginFailures.blocked(key)) return null;

        const user = await prisma.user.findUnique({
          where: {
            email: credentials.email as string,
          },
        });

        if (!user?.password) {
          loginFailures.fail(key);
          return null;
        }

        const isPasswordValid = await bcrypt.compare(
          credentials.password as string,
          user.password,
        );

        if (!isPasswordValid) {
          loginFailures.fail(key);
          return null;
        }
        loginFailures.reset(key);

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
