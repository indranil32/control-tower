#!/usr/bin/env node
/** Standalone migration runner: `npm run migrate`. */
import { closePool } from './pool';
import { migrate } from './migrate';

migrate()
  .then((msg) => {
    console.log(msg);
    return closePool();
  })
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('Migration failed:', e.message);
    process.exit(1);
  });
