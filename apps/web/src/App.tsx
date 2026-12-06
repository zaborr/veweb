import { formatCents } from '@veweb/domain';

export function App() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>veweb</h1>
      <p>En construcción. Ejemplo de precio: {formatCents(4500)} $</p>
    </main>
  );
}
