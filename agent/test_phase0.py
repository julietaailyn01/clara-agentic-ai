import os
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from backup import backup, restore, verify, DB, ENV, protect
from reservation import Reservation


class PhaseZero(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name)
        self.root = self.parent / 'app'
        (self.root / '.dev/renders').mkdir(parents=True)
        env = patch.dict(os.environ, CLARA_BACKUP_KEY_FILE=str(self.parent / 'test.key'))
        env.start()
        self.addCleanup(env.stop)
        (self.root / '.env').write_bytes(b'synthetic-private')
        (self.root / '.dev/renders/video.mp4').write_bytes(b'video')
        (self.root / '.dev/cache.log').write_bytes(b'ignored')
        db = sqlite3.connect(self.root / DB)
        self.addCleanup(db.close)
        db.execute('pragma journal_mode=wal')
        db.execute('create table records(kind text)')
        db.executemany('insert into records values (?)', [('chat',), ('memory',), ('task',)])
        db.commit()
        db.execute("insert into records values ('uncommitted')")
        self.folder = backup(self.root, self.parent / 'copies')

    def test_restore_wal(self):
        target = self.parent / 'isolated'
        restore(self.folder, target)
        self.assertEqual(verify(target)['records'], dict(chat=1, memory=1, task=1))
        self.assertFalse((target / '.env').exists())
        self.assertFalse((target / '.dev/cache.log').exists())
        self.assertEqual(protect((target / ENV).read_bytes(), True), b'synthetic-private')
        self.assertEqual((target / '.dev/renders/video.mp4').read_bytes(), b'video')
        with self.assertRaises(FileExistsError):
            restore(self.folder, self.root)

    def test_integrity(self):
        (self.folder / '.dev/renders/video.mp4').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            restore(self.folder, self.parent / 'invalid')
        self.assertFalse((self.parent / 'invalid').exists())

    def test_heartbeat(self):
        sent = Event()
        calls = []
        def exchange(url, data, *args, **kwargs):
            calls.append((url, data))
            sent.set()
        with Reservation(exchange, 'local', None, dict(id='a', lease='b'), 'task', .01) as pulse:
            self.assertTrue(sent.wait(2))
        self.assertFalse(pulse.thread.is_alive())
        self.assertEqual(calls[0], ('local/api/agent/renew', dict(kind='task', id='a', lease='b')))


if __name__ == '__main__':
    unittest.main()
