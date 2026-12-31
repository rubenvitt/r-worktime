import unittest

from rworktime_agent.titles import clean_title


class TitelTest(unittest.TestCase):
    def test_ladezeichen(self):
        for roh in ("◐ r-worktime", "⠋ r-worktime", "✳ r-worktime"):
            self.assertEqual(clean_title(roh), "r-worktime")

    def test_andere_titel_bleiben(self):
        self.assertEqual(clean_title("[1/2] make"), "[1/2] make")

    def test_leer(self):
        self.assertIsNone(clean_title("  "))
        self.assertIsNone(clean_title("⠋ "))
