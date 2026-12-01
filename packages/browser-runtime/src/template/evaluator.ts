/**
 * Self-contained EJS evaluator shared by the card-frontend iframe and the
 * fallback template sandbox. The source is emitted as a string because the
 * srcdoc iframe cannot import modules. It receives a data-only payload; the
 * page and worker never put provider settings or API keys into it.
 */

import { TEMPLATE_EJS_MESSAGE, TEMPLATE_EJS_RESULT_MESSAGE } from '@dsc/contracts'

/**
 * Evaluates one compiled body. `reply` receives
 * `{ ok, text, writes, error }`; writes are data only and are persisted by the
 * caller, never by the iframe.
 */
export const templateEvaluatorSource = `(function () {
  'use strict';
  var escapeHtml = function (value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
  var worldEntry = function (worlds, title, book) {
    var selected = typeof book === 'string' && book.trim() !== ''
      ? worlds.filter(function (world) { return world.book === book; })
      : worlds;
    for (var index = 0; index < selected.length; index += 1) {
      var world = selected[index];
      var matches = typeof title === 'number' ? world.uid === title : world.comment === String(title);
      if (matches) return world.content;
    }
    return '';
  };
  var presetPrompt = function (presets, name) {
    for (var index = 0; index < presets.length; index += 1) {
      if (presets[index].name === String(name)) return presets[index];
    }
    return null;
  };
  var failureText = function (error) {
    return error && error.message ? String(error.message) : String(error);
  };
  return function evaluate(data, reply) {
    var values = data.values && typeof data.values === 'object' ? data.values : {};
    var variables = Object.assign(Object.create(null), data.variables || {});
    var globalVariables = Object.assign(Object.create(null), data.globalVariables || {});
    var worlds = Array.isArray(data.worlds) ? data.worlds : [];
    var presets = Array.isArray(data.presets) ? data.presets : [];
    var writes = [];
    var env = Object.assign(Object.create(null), values);
    env.getvar = function (key) { return variables[String(key)]; };
    env.getglobalvar = function (key) { return globalVariables[String(key)]; };
    env.setvar = function (key, value) {
      if (!data.allowWrites) throw new Error('setvar is not available while rendering ' + data.where);
      var name = String(key);
      variables[name] = value;
      writes.push({ scope: 'chat', name: name, value: value });
      return value;
    };
    env.setglobalvar = function (key, value) {
      if (!data.allowWrites) throw new Error('setglobalvar is not available while rendering ' + data.where);
      var name = String(key);
      globalVariables[name] = value;
      writes.push({ scope: 'global', name: name, value: value });
      return value;
    };
    env.getwi = function (title, book) { return worldEntry(worlds, title, book); };
    env.getchar = function (name) {
      var target = typeof name === 'string' && name !== '' && name !== 'current'
        ? name
        : data.characterName;
      return target === data.characterName ? data.character : null;
    };
    env.getpreset = function (name) { return presetPrompt(presets, name); };
    var output = [];
    try {
      var factory = new Function(
        '__env',
        '__append',
        '__escape',
        'return (async function () { with (__env) {\\n' + data.body + '\\n} })()'
      );
      Promise.resolve(factory(
        env,
        function (value) { output.push(String(value)); },
        escapeHtml
      )).then(
        function () { reply({ ok: true, text: output.join(''), writes: writes, error: '' }); },
        function (error) { reply({ ok: false, text: '', writes: writes, error: failureText(error) }); }
      );
    } catch (error) {
      reply({ ok: false, text: '', writes: writes, error: failureText(error) });
    }
  };
})()`

/**
 * Injects the evaluator into a sandboxed card iframe. The token scopes replies
 * to the bridge that installed this document.
 */
export const buildTemplateEvaluatorScript = (token: string): string => `(function () {
  'use strict';
  var TOKEN = ${JSON.stringify(token)};
  var evaluate = ${templateEvaluatorSource};
  window.addEventListener('message', function (event) {
    var data = event.data;
    // The opaque-origin sandbox makes WindowProxy identity unreliable across
    // browsers; the unguessable per-run token is the authorization boundary.
    if (!data || data.type !== ${JSON.stringify(TEMPLATE_EJS_MESSAGE)} || data.token !== TOKEN) return;
    if (typeof data.id !== 'string') return;
    evaluate(data, function (result) {
      window.parent.postMessage({
        type: ${JSON.stringify(TEMPLATE_EJS_RESULT_MESSAGE)},
        token: TOKEN,
        id: data.id,
        ok: result.ok,
        text: result.text,
        writes: result.writes,
        error: result.error,
      }, '*');
    });
  });
})();`
