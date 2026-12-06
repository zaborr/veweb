import { createInterface } from 'node:readline/promises';
import { hashPassword, passwordProblem } from '../lib/password';
import { newTotpSecret, otpauthUrl } from '../lib/totp';

/**
 * Prints the root administrator's lines for the env file: the password hash and
 * a new authenticator secret. The password is read from the terminal, so it
 * stays out of the shell history. The hash is single-quoted because it holds
 * "$", which Docker Compose would otherwise read as variables.
 *
 *   npm run root-admin --workspace @veweb/api
 */
const rl = createInterface({ input: process.stdin, output: process.stdout });
const email = (await rl.question('Correo del administrador raíz: ')).trim().toLowerCase();
const password = await rl.question('Contraseña: ');
rl.close();
const problem = passwordProblem(password);
if (problem) {
  console.error(problem);
  process.exit(1);
}
const secret = newTotpSecret();
console.info(`
ROOT_ADMIN_EMAIL=${email}
ROOT_ADMIN_PASSWORD_HASH='${await hashPassword(password)}'
ROOT_ADMIN_TOTP_SECRET=${secret}

Añade la clave a la app de códigos (o abre este enlace en el móvil):
${otpauthUrl(secret, email)}
`);
