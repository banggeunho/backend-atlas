import { pbkdf2 } from 'node:crypto';
import { promisify } from 'node:util';

const ROUNDS = 600_000;
const derive = promisify(pbkdf2);

export const hashPassword = () => derive('password', 'sixteen-byte-salt', ROUNDS, 32, 'sha256');
