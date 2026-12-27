import { mkdirSync, writeFileSync } from 'node:fs';
import { facts } from './tables';

mkdirSync('server/.made', { recursive: true });
writeFileSync('server/.made/tracks.json', JSON.stringify(facts()));
