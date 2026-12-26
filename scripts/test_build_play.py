"""Offline checks for the Mac launcher, without a server or a signing identity."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import build_play as play

class PlayBuildTests(unittest.TestCase):
    def test_host(self):
        self.assertEqual(play.origin('HTTPS://Walk.Domain.in/'),'https://walk.domain.in')
        for name in ('http://walk.domain.in','http://localhost:8000','https://host.trycloudflare.com',
                     'walk.domain.in/other','https://user@walk.domain.in','192.168.0.1','demo.invalid',
                     'host.example.org','walk.test','localhost','https://walk.domain.in?secret=1'):
            with self.assertRaises(ValueError, msg=name):
                play.origin(name)

    def test_private_status(self):
        status = dict(status='ok',routing=True,sos_channel='device',public_signup=False,cloud_sms=False,live_alerts=False)
        play.check_status(status)
        for key, value in status.items():
            invalid = status.copy()
            del invalid[key]
            with self.assertRaises(ValueError):
                play.check_status(invalid)
            invalid[key] = not value if isinstance(value,bool) else 'other'
            with self.assertRaises(ValueError):
                play.check_status(invalid)

    def test_clean_build_folder(self):
        with TemporaryDirectory() as tmp:
            stage = play.stage(Path(tmp),'https://walk.test')
            self.assertEqual((stage.parent/'api/.env').read_text(),'PUBLIC_BASE_URL=https://walk.test\n')
            self.assertTrue((stage/'gradlew').stat().st_mode & 0o100)
            self.assertTrue((stage/'app/src/smsReview/AndroidManifest.xml').is_file())
            self.assertFalse((stage/'local.properties').exists())
            self.assertFalse((stage/'app/build').exists())
            self.assertFalse(any(p.suffix in ('.jks','.keystore','.p12','.sqlite') for p in stage.rglob('*')))

if __name__ == '__main__':
    unittest.main()
