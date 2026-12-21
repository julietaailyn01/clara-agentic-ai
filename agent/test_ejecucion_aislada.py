import unittest
from ejecucion_aislada import validate


class IsolationContractTests(unittest.TestCase):
    def test_rejects_external_and_hidden_paths(self):
        for name in ("../host","/outside","safe/.env","safe//run","C:/secret","foo\\outside"):
            with self.subTest(name=name),self.assertRaises(ValueError):
                validate({"fixture.test.mjs":"",name:""})
        validate({"fixture.test.mjs":"","src/calculator.mjs":"export const sum=(a,b)=>a+b;"})
