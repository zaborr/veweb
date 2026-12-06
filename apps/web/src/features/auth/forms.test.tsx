import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { CodeForm, SignInForm, SignUpForm } from './forms';

describe('SignInForm', () => {
  it('sends what was typed and shows the API message on failure', async () => {
    const onSubmit = vi.fn(async () => {
      throw new ApiError(400, 'bad_sign_in', 'El correo o la contraseña no son correctos.');
    });
    render(<SignInForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Correo electrónico'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'secreto');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(onSubmit).toHaveBeenCalledWith('ana@example.com', 'secreto');
    expect(await screen.findByRole('alert')).toHaveTextContent('El correo o la contraseña no son correctos.');
  });
});

describe('SignUpForm', () => {
  it('puts field errors next to their field', async () => {
    const onSubmit = vi.fn(async () => {
      throw new ApiError(400, 'weak_password', 'La contraseña tiene que tener al menos 10 caracteres.', {
        password: 'La contraseña tiene que tener al menos 10 caracteres.',
      });
    });
    render(<SignUpForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Correo electrónico'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'corta');
    await userEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    const password = screen.getByLabelText('Contraseña');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription(/al menos 10 caracteres/);
  });

  it('keeps the address of a personal invitation', () => {
    render(<SignUpForm fixedEmail="luis@example.com" onSubmit={vi.fn()} />);
    const email = screen.getByLabelText('Correo electrónico');
    expect(email).toHaveValue('luis@example.com');
    expect(email).toHaveAttribute('readonly');
  });
});

describe('CodeForm', () => {
  it('sends the code once even when clicked twice', async () => {
    let resolve: () => void = () => undefined;
    const onSubmit = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(<CodeForm label="Código" button="Continuar" onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('Código'), '123456');
    const button = screen.getByRole('button', { name: 'Continuar' });
    await userEvent.click(button);
    await userEvent.click(screen.getByRole('button', { name: 'Un momento…' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    resolve();
  });
});
