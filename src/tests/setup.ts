import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { assertQaDatabase } from '../../scripts/qa-env.mjs';

assertQaDatabase();
