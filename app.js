import dotenv from 'dotenv';
import { start } from './src/server.js';

// Persistent env first (outside the per-release clone), then the release's own
// .env for local/manual runs. The hosting deploy swaps deploys/current to a new
// release folder on every push, so secrets belong in deploys/.env (../.env) or
// the site root (../../.env), never in the release clone.
dotenv.config({ path: ['../.env', '../../.env', '.env'], quiet: true });

start();
