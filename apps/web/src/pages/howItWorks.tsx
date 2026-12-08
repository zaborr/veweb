import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Button, Card } from '../components/ui';
import { t } from '../i18n';

const SEEN = 'veweb-howto-seen';

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN) === '1';
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN, '1');
  } catch {
    // Without storage the card simply shows again.
  }
}

const STEPS = () => [
  {
    title: t('Elige en un GB'),
    text: t(
      'Cada GB es una compra en grupo con su catálogo y su fecha de cierre. Añade lo que quieras al carrito.',
    ),
  },
  {
    title: t('Haz el pedido'),
    text: t(
      'Elige dónde te lo enviamos y confirma. Puedes cambiar los productos mientras el GB siga abierto.',
    ),
  },
  {
    title: t('Paga'),
    text: t(
      'Con cripto (se comprueba solo en la blockchain) o como explique el organizador. El pedido cuenta cuando está pagado.',
    ),
  },
  {
    title: t('Te avisamos'),
    text: t(
      'Cuando se confirma el pago y cuando sale el envío, con su número de seguimiento. Los avisos llegan a Mensajes y, si quieres, por correo.',
    ),
  },
  {
    title: t('Testings de laboratorio'),
    text: t(
      'Entre todos pagamos análisis de un laboratorio independiente. Si te apuntas, verás el informe cuando llegue.',
    ),
  },
];

/** Five steps for someone new. */
export function HowItWorksPage() {
  markSeen();
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3.5">
      <h1 className="m-0 text-[26px] tracking-tight">{t('Cómo funciona')}</h1>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {STEPS().map((s, i) => (
          <li key={s.title}>
            <Card>
              <h2 className="m-0 text-[17px]">
                {i + 1}. {s.title}
              </h2>
              <p className="m-0 text-[15px] text-ink-soft">{s.text}</p>
            </Card>
          </li>
        ))}
      </ol>
      <Link to="/" className="text-[15px] font-semibold text-action">
        {t('← Tus GB')}
      </Link>
    </div>
  );
}

/** On the home page until it is read or closed once. */
export function HowItWorksCard() {
  const [hidden, setHidden] = useState(seen);
  if (hidden) return null;
  return (
    <Card>
      <h2 className="m-0 text-[17px]">{t('¿Primera vez? Así funciona')}</h2>
      <p className="m-0 text-[15px]">
        {t('Elige productos en un GB, haz el pedido, págalo y te avisamos cuando salga.')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link to="/como-funciona" className="inline-flex min-h-11 items-center font-semibold text-action">
          {t('Ver los pasos →')}
        </Link>
        <Button
          tone="secondary"
          onClick={() => {
            markSeen();
            setHidden(true);
          }}
        >
          {t('Ya lo sé')}
        </Button>
      </div>
    </Card>
  );
}
