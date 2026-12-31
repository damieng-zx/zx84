import { firmwareManifest } from './firmware.ts';

process.stdout.write(JSON.stringify(firmwareManifest()));
