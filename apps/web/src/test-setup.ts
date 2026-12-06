import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// Tests read the Spanish texts, whatever the machine's language.
import { setLangForTests } from './i18n';
setLangForTests('es');
