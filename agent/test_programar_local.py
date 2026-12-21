import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from programar_local import checked_paths, export_review, git, proposal, snapshot


class LocalDeveloperTests(unittest.TestCase):
    def test_model_cannot_change_tests_or_private_paths(self):
        with self.assertRaises(ValueError):
            checked_paths(["src/credentials.js"])
        with self.assertRaises(ValueError):
            proposal(json.dumps({"plan":"cambio","changes":{"tests/e2e.mjs":"datos"}}),{"src/main.mjs"})

    def test_review_is_an_independent_branch_and_keeps_original(self):
        with TemporaryDirectory() as temporary:
            root=Path(temporary).resolve()
            repo=root/"repo"
            out=root/"out"
            hooks=out/"hooks"
            hooks.mkdir(parents=True)
            repo.mkdir()
            git(repo,hooks,"init","-b","main")
            path=repo/"main.mjs"
            path.write_text("export const n=1;\n",encoding="utf8")
            git(repo,hooks,"add","--","main.mjs")
            git(repo,hooks,"-c","user.name=Fixture","-c","user.email=fixture@localhost","commit","-m","Base ficticia")
            base=git(repo,hooks,"rev-parse","HEAD").decode().strip()
            self.assertEqual(snapshot(repo,hooks,base,{"main.mjs"})["main.mjs"].strip(),"export const n=1;")
            clone,branch=export_review(repo,out,hooks,base,{"main.mjs":"export const n=2;\n"})
            self.assertEqual(branch,"clara/revision-local")
            self.assertEqual(path.read_text().strip(),"export const n=1;")
            self.assertEqual(git(repo,hooks,"rev-parse","HEAD").decode().strip(),base)
            self.assertEqual((clone/"main.mjs").read_text().strip(),"export const n=2;")
            self.assertIn(b"+export const n=2;",(out/"cambios.patch").read_bytes())
