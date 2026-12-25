// Explicit, paid synthetic check. Inject just OPENAI_API_KEY using fnox.
if (!process.argv.includes('--run') || !process.env.OPENAI_API_KEY) {
  console.error('Requires --run and a provider credential injected through fnox.');
  process.exit(2);
}
async function check() {
  const key = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const { transcribe, defaults } = await import('../src/core.mjs');
  const audio = await require('./synthetic-fixture.cjs')();
  const text = await transcribe({
    audio,
    key,
    settings: { ...defaults, audioModel: 'gpt-transcribe', language: 'en' },
  });
  if (!/report/i.test(text) || !/tomorrow/i.test(text)) throw Error();
  console.log('Synthetic transcription passed.');
}
check().catch(() => {
  console.error('Synthetic transcription failed.');
  process.exitCode = 1;
});
