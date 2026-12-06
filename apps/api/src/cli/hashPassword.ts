import { createInterface } from 'node:readline/promises';
import { hashPassword, passwordProblem } from '../lib/password';

/**
 * Prints the hash for ROOT_ADMIN_PASSWORD_HASH. The password is read from the
 * terminal, so it stays out of the shell history.
 *
 *   npm run hash-password --workspace @veweb/api
 */
const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question('Contraseña del administrador raíz: ');
rl.close();
const problem = passwordProblem(password);
if (problem) {
  console.error(problem);
  process.exit(1);
}
console.info(await hashPassword(password));
