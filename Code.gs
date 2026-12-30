/**
 * Постит в Discord каждый новый релиз мода GTFO с Thunderstore.
 * Категории не фильтруются, моды с тегом "AI Generated" тоже попадают в канал.
 *
 * Установка описана в README.md. Коротко: свойство скрипта DISCORD_WEBHOOK_URL,
 * затем один раз запустить функцию setup.
 */
const SITE = 'https://thunderstore.io';
const LISTING = SITE + '/api/cyberstorm/listing/gtfo/?ordering=last-updated&page=';
const CHECK_EVERY_MINUTES = 5; // можно 1, 5, 10, 15 или 30
const PAGES = 3;               // сколько страниц свежих модов смотреть за раз
const FRESH_DAYS = 14;         // незнакомый мод старше этого не считается новым
const KEEP_DAYS = 30;          // сколько помнить мод без обновлений
const COLOR = 4474879;         // цвет карточек самого Thunderstore
const DAY = 24 * 60 * 60 * 1000;

/** Запустить один раз: запоминает вышедшие моды и включает проверку по таймеру. */
function setup() {
  webhookUrl_();
  let count = 0;
  for (let page = 1; page <= 30; page++) {
    const mods = fetchPage_(page);
    mods.forEach(remember_);
    count += mods.length;
    const rest = mods.filter(m => !m.pinned);
    if (!mods.length || rest.some(m => age_(m) > FRESH_DAYS)) break;
  }
  stop();
  ScriptApp.newTrigger('checkReleases').timeBased().everyMinutes(CHECK_EVERY_MINUTES).create();
  console.log('Готово: запомнил ' + count + ' модов, новые релизы пойдут в канал.');
}

/** Выключает бота. */
function stop() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'checkReleases')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** Отправляет в канал карточку последнего релиза, чтобы проверить вебхук. */
function testPost() {
  const latest = fetchPage_(1).filter(m => !m.pinned)[0];
  console.log(send_(latest) === 'ok' ? 'Карточка отправлена' : 'Не отправилось, попробуй ещё раз');
}

/** Вызывается таймером. */
function checkReleases() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const known = PropertiesService.getScriptProperties().getProperties();
    const fresh = {};
    for (let page = 1; page <= PAGES; page++) {
      let mods;
      try {
        mods = fetchPage_(page);
      } catch (e) {
        console.warn('Thunderstore не ответил, повторю в следующий раз: ' + e.message);
        break;
      }
      mods.forEach(m => {
        const saved = known[key_(m)];
        if (saved && compare_(m.version, saved.split('|')[0]) <= 0) return;
        if (!saved && age_(m) > FRESH_DAYS) return;
        fresh[m.id] = m;
      });
    }
    const queue = Object.values(fresh).sort((a, b) => a.updated - b.updated);
    for (const mod of queue) {
      // При 'later' выходим: этот и остальные релизы уйдут при следующей проверке.
      if (send_(mod) === 'later') break;
      remember_(mod);
      Utilities.sleep(1000);
    }
    forgetOld_(known);
  } finally {
    lock.releaseLock();
  }
}

function fetchPage_(page) {
  const r = UrlFetchApp.fetch(LISTING + page, { muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return []; // страниц больше нет
  if (r.getResponseCode() !== 200) throw new Error('код ' + r.getResponseCode());
  return JSON.parse(r.getContentText()).results.map(toMod_).filter(m => m.version);
}

function toMod_(p) {
  // В списке нет номера версии, но он есть в имени файла иконки.
  const version = /-(\d+\.\d+\.\d+)\.png/.exec(p.icon_url || '');
  return {
    id: p.namespace + '-' + p.name,
    name: p.name,
    owner: p.namespace,
    version: version && version[1],
    description: p.description || '',
    icon: p.icon_url,
    downloads: p.download_count,
    categories: p.categories.map(c => c.name),
    pinned: p.is_pinned,
    updated: Date.parse(p.last_updated.replace(/\.(\d{3})\d*/, '.$1')),
  };
}

function makeMessage_(mod) {
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      author: { name: mod.owner },
      title: (mod.name + ' v' + mod.version).slice(0, 256),
      url: SITE + '/c/gtfo/p/' + mod.owner + '/' + mod.name + '/',
      description: mod.description.slice(0, 4000),
      color: COLOR,
      timestamp: new Date(mod.updated).toISOString(),
      thumbnail: { url: mod.icon },
      fields: [
        { name: 'Total downloads', value: String(mod.downloads) },
        { name: 'Categories', value: mod.categories.join(', ').slice(0, 1024) || 'None' },
      ],
    }],
  };
}

/** 'ok' - отправлено, 'skip' - Discord не принял эту карточку, 'later' - повторить позже. */
function send_(mod) {
  let r;
  try {
    r = UrlFetchApp.fetch(webhookUrl_(), {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(makeMessage_(mod)),
      muteHttpExceptions: true,
    });
  } catch (e) {
    console.warn('Discord не ответил, повторю в следующий раз');
    return 'later';
  }
  const code = r.getResponseCode();
  if (code >= 200 && code < 300) return 'ok';
  if (code === 401 || code === 404) {
    throw new Error('Discord ответил ' + code + ': вебхук удалён или ссылка неверная');
  }
  console.warn('Discord ответил ' + code + ' на ' + mod.id + ' ' + mod.version);
  return code === 400 ? 'skip' : 'later';
}

function webhookUrl_() {
  const url = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL');
  if (!url) throw new Error('Сначала добавь свойство скрипта DISCORD_WEBHOOK_URL');
  return url.trim();
}

function key_(mod) { return 'mod:' + mod.id; }

function remember_(mod) {
  PropertiesService.getScriptProperties().setProperty(key_(mod), mod.version + '|' + mod.updated);
}

function forgetOld_(known) {
  Object.keys(known)
    .filter(k => k.startsWith('mod:') && Date.now() - Number(known[k].split('|')[1]) > KEEP_DAYS * DAY)
    .forEach(k => PropertiesService.getScriptProperties().deleteProperty(k));
}

function age_(mod) { return (Date.now() - mod.updated) / DAY; }

function compare_(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
