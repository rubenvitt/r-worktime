import contextlib
import io
import os
import tempfile
import unittest
import unittest.mock

from rworktime_agent.__main__ import main
from rworktime_agent.config import Config, Paths


class ConfigureTest(unittest.TestCase):
    def test_titel_bleiben_aus_bis_man_sie_einschaltet(self):
        with tempfile.TemporaryDirectory() as ordner:
            env = {"HOME": ordner, "XDG_RUNTIME_DIR": ordner}

            def configure(*optionen):
                argv = ["r-worktime-agent", "configure", "--server", "https://a.example", *optionen]
                with unittest.mock.patch.dict(os.environ, env, clear=True), unittest.mock.patch("sys.argv", argv), \
                        unittest.mock.patch("rworktime_agent.__main__.restart_service"), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(main(), 0)
                return Config.load(Paths.from_env(env).config).send_titles
            self.assertTrue(configure())
            self.assertFalse(configure("--no-titles"))
            self.assertFalse(configure())
            self.assertTrue(configure("--titles"))
