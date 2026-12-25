import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
fs.mkdirSync('build', { recursive: true });
execFileSync(
  'swiftc',
  [
    'native/Helper.swift',
    'native/ProviderCredential.swift',
    'native/FnKeys.swift',
    'native/InstalledApps.swift',
    'native/VisibleWords.swift',
    'native/ContextTerms.swift',
    'native/SemanticMatch.swift',
    'native/MandarinReview.swift',
    'native/WebDestination.swift',
    '-o',
    'build/WhisperDeskHelper',
    '-O',
    '-framework',
    'AppKit',
    '-framework',
    'ApplicationServices',
    '-module-cache-path',
    '/private/tmp/whisperdesk-swift-cache',
  ],
  { stdio: 'inherit' },
);
execFileSync('codesign', ['--force', '--sign', '-', 'build/WhisperDeskHelper'], { stdio: 'inherit' });

// Use the same W artwork as the sidebar for every application icon size.
execFileSync('swift', ['-module-cache-path', '/private/tmp/whisperdesk-swift-cache', 'scripts/icon.swift', 'build/icon.png'], { stdio: 'inherit' });
fs.mkdirSync('build/WhisperDesk.iconset', { recursive: true });
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2])
    execFileSync(
      'sips',
      [
        '-z',
        String(size * scale),
        String(size * scale),
        'build/icon.png',
        '--out',
        `build/WhisperDesk.iconset/icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`,
      ],
      { stdio: 'ignore' },
    );
execFileSync('iconutil', ['-c', 'icns', 'build/WhisperDesk.iconset', '-o', 'build/WhisperDesk.icns'], {
  stdio: 'inherit',
});
