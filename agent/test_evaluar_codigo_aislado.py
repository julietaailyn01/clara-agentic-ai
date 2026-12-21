import json
import unittest

from evaluar_codigo_aislado import candidate_files, SCENARIO


class BenchmarkContractTests(unittest.TestCase):
    def test_model_cannot_replace_hidden_checks_or_write_other_files(self):
        for unexpected in ("fixture.test.mjs","../credenciales.txt","package.json"):
            with self.subTest(unexpected=unexpected),self.assertRaises(ValueError):
                candidate_files(json.dumps({**SCENARIO,unexpected:"ignored"}))
        trial=candidate_files(json.dumps(SCENARIO))
        self.assertIn("fixture.test.mjs",trial)
        self.assertEqual(len(trial),3)
