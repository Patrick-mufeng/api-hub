// ============ 入口：注册页面 + 启动外壳 ============
import { register, start } from './shell.js';
import * as home from './pages/home.js';
import * as nodes from './pages/nodes.js';
import * as vault from './pages/vault.js';
import * as logs from './pages/logs.js';
import * as settings from './pages/settings.js';

register('home', home);
register('nodes', nodes);
register('vault', vault);
register('logs', logs);
register('settings', settings);
start();
