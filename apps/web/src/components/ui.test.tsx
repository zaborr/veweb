import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, Field, Notice, QuantityStepper } from './ui';

describe('Button', () => {
  it('blocks double clicks while busy', async () => {
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        Confirmar pedido
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Un momento…' });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Field', () => {
  it('ties the label, the help and the error to the input', () => {
    render(<Field label="Correo electrónico" help="El que usas a diario" error="Falta la arroba" />);
    const input = screen.getByLabelText('Correo electrónico');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('El que usas a diario Falta la arroba');
    expect(screen.getByRole('alert')).toHaveTextContent('Falta la arroba');
  });
});

describe('Notice', () => {
  it('announces warnings', () => {
    render(<Notice tone="warn" title="Tienes un pago pendiente" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Tienes un pago pendiente');
  });
});

describe('QuantityStepper', () => {
  function Counter({ max }: { max?: number }) {
    const [value, setValue] = useState(0);
    return <QuantityStepper value={value} onChange={setValue} max={max} label="unidades de Producto A" />;
  }

  it('adds and removes units within the limits', async () => {
    render(<Counter max={2} />);
    const less = screen.getByRole('button', { name: 'Quitar uno' });
    const more = screen.getByRole('button', { name: 'Añadir uno' });
    expect(less).toBeDisabled();
    await userEvent.click(more);
    await userEvent.click(more);
    expect(screen.getByRole('status')).toHaveTextContent('2');
    expect(more).toBeDisabled();
    await userEvent.click(less);
    expect(screen.getByRole('status')).toHaveTextContent('1');
  });
});
