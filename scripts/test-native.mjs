import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-fn-'));
try {
  const executable = path.join(root, 'FnKeysTests');
  execFileSync(
    'swiftc',
    [
      'native/FnKeys.swift',
      'native/InstalledApps.swift',
      'native/VisibleWords.swift',
      'native/ContextTerms.swift',
      'native/SemanticMatch.swift',
      'native/MandarinReview.swift',
      'native/WebDestination.swift',
      'tests/FnKeysTests.swift',
      'tests/InstalledAppsTests.swift',
      'tests/SemanticMatchTests.swift',
      '-module-cache-path',
      path.join(root, 'cache'),
      '-o',
      executable,
    ],
    { stdio: 'inherit' },
  );
  execFileSync(executable, [], { stdio: 'inherit' });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
