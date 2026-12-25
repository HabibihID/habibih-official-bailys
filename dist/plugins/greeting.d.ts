import type { Client } from '../client.js';
import type { Painter } from './terminal.js';
export declare const composeGreeting: (client: Client, painter: Painter, title: string, art: string | false) => Promise<string[]>;
