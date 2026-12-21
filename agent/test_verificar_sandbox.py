import unittest

from verificar_sandbox import check_host


class SandboxPolicyTests(unittest.TestCase):
    def test_actual_inspection_rejects_weakened_configuration(self):
        clean={"NetworkMode":"none","ReadonlyRootfs":True,"Privileged":False,
               "Memory":384*1024**2,"MemorySwap":384*1024**2,"PidsLimit":48,"NanoCpus":1_000_000_000,
               "PidMode":"", "IpcMode":"none", "CapDrop":["ALL"],"SecurityOpt":["no-new-privileges"],
               "Tmpfs":{"/workspace":"rw,nosuid,nodev,noexec,size=24m,mode=1777"}}
        check_host(clean,{"Mounts":[{"Type":"tmpfs","Destination":"/workspace"}]})
        for field,value in (("NetworkMode","bridge"),("IpcMode","host"),("PidsLimit",0),("Privileged",True),
                            ("SecurityOpt",[]),("Binds",["/var/run/docker.sock:/var/run/docker.sock"]),
                            ("Tmpfs",{"/workspace":"rw,exec"})):
            with self.subTest(field=field),self.assertRaises(ValueError):
                check_host({**clean,field:value},{"Mounts":[]})
