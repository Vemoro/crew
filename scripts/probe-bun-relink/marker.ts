const expected = process.argv.at(-1);
try {
  JSON.stringify(1n);
  process.exitCode = 1;
} catch (error) {
  const hash = new Bun.CryptoHasher('sha256');
  hash.update(await Bun.file(process.execPath).arrayBuffer());
  console.log(JSON.stringify({name: error.name, message: error.message, binary: hash.digest('hex')}));
  process.exitCode = Number(!(error instanceof TypeError && error.message === expected));
}
