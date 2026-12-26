import { dlopen } from 'bun:ffi';
import { lstatSync } from 'node:fs';
import { toNamespacedPath } from 'node:path';
import { InputError, requireInput } from '../server/inputs';

export function requireUnusedExportTarget(destination: string) {
  requireInput(!lstatSync(destination, { throwIfNoEntry: false }), 'Der gewünschte Export-Zielpfad ist bereits vorhanden.');
}

function moveOnWindows(source: string, destination: string) {
  const kernel = dlopen('kernel32.dll', { MoveFileW: { args: ['ptr', 'ptr'], returns: 'i32' } });
  try {
    const wide = (path: string) => Buffer.from(toNamespacedPath(path) + '\0', 'utf16le');
    return kernel.symbols.MoveFileW(wide(source), wide(destination)) !== 0;
  } finally { kernel.close(); }
}

const linuxSyscall = { syscall: { args: ['i64', 'i64', 'ptr', 'i64', 'ptr', 'i64'], returns: 'i64' } } as const;

function loadLinuxLibc(musl: string) {
  try { return dlopen('libc.so.6', linuxSyscall); }
  catch { return dlopen(musl, linuxSyscall); }
}

function moveOnLinux(source: Buffer, destination: Buffer) {
  // Linux assigns different renameat2 syscall numbers to x86-64 and AArch64.
  const abi = process.arch === 'x64' ? { renameat2: 316n, musl: 'libc.musl-x86_64.so.1' }
    : process.arch === 'arm64' ? { renameat2: 276n, musl: 'libc.musl-aarch64.so.1' } : undefined;
  if (!abi) return false;
  const atCurrentDirectory = -100n;
  const renameNoReplace = 1n;
  // Call the kernel through libc's variadic syscall entry point, also available on musl without a renameat2 wrapper.
  const libc = loadLinuxLibc(abi.musl);
  try {
    return libc.symbols.syscall(abi.renameat2, atCurrentDirectory, source, atCurrentDirectory, destination, renameNoReplace) === 0n;
  } finally { libc.close(); }
}

function moveOnMac(source: Buffer, destination: Buffer) {
  const renameExclusive = 4;
  const system = dlopen('/usr/lib/libSystem.B.dylib', { renamex_np: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' } });
  try { return system.symbols.renamex_np(source, destination, renameExclusive) === 0; }
  finally { system.close(); }
}

function moveExclusive(source: string, destination: string) {
  if (process.platform === 'win32') return moveOnWindows(source, destination);
  const oldPath = Buffer.from(source + '\0');
  const newPath = Buffer.from(destination + '\0');
  if (process.platform === 'linux') return moveOnLinux(oldPath, newPath);
  if (process.platform === 'darwin') return moveOnMac(oldPath, newPath);
  return false;
}

export function publishExportDirectory(source: string, destination: string) {
  let published: boolean;
  try {
    published = moveExclusive(source, destination);
  } catch (error) {
    throw new InputError('Das System stellt die geschützte Bereitstellung des Exportordners nicht zur Verfügung.', { cause: error });
  }
  if (published) return;
  requireUnusedExportTarget(destination);
  throw new InputError('Der Exportordner konnte nicht bereitgestellt werden. Prüfe Zugriffsrechte und Dateisystem des Zielverzeichnisses.');
}
