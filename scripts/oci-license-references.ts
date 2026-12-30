export const readmeLicenses = new Map([
  ['pg-types@2.2.0', {
    sha256: 'ecda9bca71d3f0cee4e600d1dd2bef336213f39ef2e8fca6a1a1c1c8723f643a',
    source: 'https://github.com/brianc/node-pg-types/blob/d9d9dfb87eb50914043cbc178c301b7dd3b0c50d/README.md',
  }],
  ['pgpass@1.0.5', {
    sha256: '62549909404b5a0dcb2b4b74c9a930baf8095dbcfa1543c4ffc79378acd22b57',
    source: 'https://github.com/hoegaarden/pgpass/blob/4230ed5e417ba6044ea7eb80b7c33db9ec301398/README.md',
  }],
]);

export const rolldownLicense = {
  licenseSha256: '23ecfff35a5a2e80d92142f75228912c3b1abc4b5a8337a821ff4397e2f9f734',
  thirdPartySha256: 'a877291d800ed43692f3f9ae09d8e01cc6f7293ad39d43896059c188ffbb8b7c',
  source: 'https://github.com/rolldown/rolldown/blob/b9c75ddc8bd50f2c1a4c7be0b548bdab5cba85ab/LICENSE',
};

export const rolldownBindings = new Map([
  ['@rolldown/binding-linux-x64-gnu@1.2.19', {
    nativeFile: 'rolldown-binding.linux-x64-gnu.node',
    nativeSha256: '7e79113e678d4bd365ac7cda25307e0fcde747c3da04a97a06812b3cdcba5d65',
  }],
  ['@rolldown/binding-linux-x64-musl@1.2.19', {
    nativeFile: 'rolldown-binding.linux-x64-musl.node',
    nativeSha256: 'd801838a50bf70dffe2fc8ac5dc836b8f341056c530fc23b60a6942dc1431d1c',
  }],
]);
