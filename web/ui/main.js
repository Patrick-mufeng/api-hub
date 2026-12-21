// ============ 入口：登记五个页面，启动外壳 ============
import * as shell from './shell.js';
import * as subscribe from './pages/subscribe.js';
import * as nodes from './pages/nodes.js';
import * as runs from './pages/runs.js';
import * as sources from './pages/sources.js';
import * as settings from './pages/settings.js';

shell.register('subscribe', subscribe);
shell.register('nodes', nodes);
shell.register('runs', runs);
shell.register('sources', sources);
shell.register('settings', settings);
shell.start();
