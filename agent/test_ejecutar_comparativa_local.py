import hashlib
from pathlib import Path
import tempfile
import unittest

from ejecutar_comparativa_local import stage_cache


class ComparisonCacheTests(unittest.TestCase):
    def test_stage_copies_verified_bytes_without_changing_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            original=folder/"original"
            original.write_bytes(b"ficticio")
            relative=Path("blobs/example")
            blobs={relative:(original,hashlib.sha256(b"ficticio").hexdigest(),8)}
            staged=folder/"staged"
            stage_cache(staged,{},blobs)
            (staged/relative).write_bytes(b"separado")
            self.assertEqual(original.read_bytes(),b"ficticio")

    def test_stage_refuses_a_changed_blob(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            original=folder/"original"
            original.write_bytes(b"ficticio")
            with self.assertRaises(ValueError):
                stage_cache(folder/"staged",{}, {Path("blobs/example"):(original,"0"*64,8)})

    def test_case_timeout_does_not_prevent_next_case(self):
        from ejecutar_comparativa_local import evaluate_case
        import subprocess
        def evaluate(_image,model,_port,case,**_kwargs):
            if case=="agenda":
                raise subprocess.TimeoutExpired("docker", 2)
            return {"model":model,"case":case,"attempts":[{"attempt":1,"testExit":0}]}
        rows=[evaluate_case(evaluate,"image","model",11437,case,{}) for case in ("agenda","inventario")]
        self.assertEqual(rows[0]["state"],"timeout")
        self.assertEqual(rows[1]["attempts"][0]["testExit"],0)

    def test_docker_cleanup_failure_is_not_treated_as_recoverable_timeout(self):
        from ejecutar_comparativa_local import evaluate_case
        def evaluate(*_args,**_kwargs):
            raise RuntimeError("Limpieza incierta")
        with self.assertRaises(RuntimeError):
            evaluate_case(evaluate,"image","model",11437,"agenda",{})
