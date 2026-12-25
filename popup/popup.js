// The popup only changes presentation; the existing storage keys remain intact.
const defaults = { ...Object.fromEntries(OPTIONS.map(o => [o.key, o.on])), captionSize: 100, ...AMBIENT_DEFAULTS, ...CAPTION_POSITION_DEFAULTS };
const definitions = Object.fromEntries(OPTIONS.map(o => [o.key, o]));
const root = document.getElementById('settings');
const controls = [];
let settings = { ...defaults };

function section(title) {
  const el = document.createElement('section');
  const heading = document.createElement('h2'); heading.textContent = title;
  el.append(heading); root.append(el); return el;
}
function toggle(parent, {label, key, invert = false, keys, visible}) {
  const row = document.createElement('label'); row.className = 'setting';
  const name = document.createElement('span'); name.className = 'setting-name'; name.textContent = label || definitions[key].label;
  const input = document.createElement('input'); input.type = 'checkbox'; input.setAttribute('role', 'switch');
  const track = document.createElement('span'); track.className = 'switch'; track.setAttribute('aria-hidden', 'true');
  row.append(name, input, track); parent.append(row);
  const control = {row, input, key, keys, invert, visible}; controls.push(control);
  input.addEventListener('change', () => {
    const changes = {};
    if (keys) for (const item of keys) changes[item] = input.checked;
    else {
      if (key === 'watchBelow' && settings.watchSimplify == null) changes.watchSimplify = !!settings.watchBelow;
      changes[key] = invert ? !input.checked : input.checked;
    }
    Object.assign(settings, changes); update(); chrome.storage.sync.set(changes);
  });
  return control;
}
function group(parent, title, keys, entries) {
  toggle(parent, {label:title, keys});
  const details = document.createElement('details'); details.className = 'customize';
  const summary = document.createElement('summary'); summary.textContent = 'Customize';
  details.append(summary);
  for (const [key, label] of entries) toggle(details, {key, label});
  parent.append(details);
}
let sizeSlider, sizeValue;
const rangeControls = [];
function update() {
  for (const { key, input, output, config } of rangeControls) {
    if (input.matches(":active")) continue;
    input.value = rangeSliderValue(config, settings[key]);
    output.textContent = `${input.value}${config.unit}`;
  }
  if (sizeSlider) {
    const size = Number(settings.captionSize);
    sizeSlider.value = Number.isFinite(size) ? Math.max(50, Math.min(200, size)) : 100;
    sizeValue.textContent = `${sizeSlider.value}%`;
  }
  for (const c of controls) {
    c.row.hidden = !!c.visible && !c.visible(settings);
    if (c.displayOnly) continue;
    if (c.keys) {
      const count = c.keys.filter(key => !!settings[key]).length;
      c.input.checked = count === c.keys.length;
      c.input.indeterminate = count > 0 && count < c.keys.length;
      c.input.setAttribute('aria-label', `${c.row.querySelector('.setting-name').textContent}${c.input.indeterminate ? ' (partially enabled)' : ''}`);
    } else {
      const value = c.key === 'watchSimplify' ? (settings.watchSimplify ?? settings.watchBelow) : settings[c.key];
      c.input.checked = c.invert ? !value : !!value;
    }
  }
}
const feed = section('Feed');
toggle(feed, {key:'rows', label:'Netflix-style rows'});
toggle(feed, {key:'rowsSound', label:'Preview sound', visible:s => s.rows});
const soundHint = document.createElement('p'); soundHint.className='hint';
soundHint.textContent='The in-feed sound shortcut is temporary. Changing this switch resets it; sound may require a browser interaction.';
feed.append(soundHint);
controls.push({row:soundHint, visible:s => s.rows, displayOnly:true});
toggle(feed, {key:'home', label:'Hide Home feed'});
toggle(feed, {key:'calmAds', label:'Hide ad tiles and banners'});
const feedMore = document.createElement('details'); feedMore.className='customize';
const feedSummary = document.createElement('summary'); feedSummary.textContent='Native Home options'; feedMore.append(feedSummary);
for (const key of ['calmChips','calmShelves','calmMeta','calmCols','calmThumbs']) toggle(feedMore, {key});
feed.append(feedMore);
const feedHint = document.createElement('p'); feedHint.className='hint';
feedHint.textContent='These options apply to YouTube’s native Home layout. The custom rows hide the topic bar and exclude some ads and shelves.';
feedMore.append(feedHint);
controls.push({row:feedMore, visible:s => !s.home && !s.rows, displayOnly:true});

const watch = section('Watch');
toggle(watch, {key:'ambient', label:'Ambient glow'});
const glowDetails = document.createElement('details');
glowDetails.className = 'customize';
const glowSummary = document.createElement('summary');
glowSummary.textContent = 'Glow settings';
glowDetails.append(glowSummary);
function addRangeSliders(parent, definitions) {
  for (const [key, config] of Object.entries(definitions)) {
    const wrap = document.createElement('div'); wrap.className = 'size-setting';
    const header = document.createElement('div'); header.className = 'size-header';
    const label = document.createElement('label'); label.htmlFor = key; label.textContent = config.label;
    const output = document.createElement('output'); output.htmlFor = key;
    const input = document.createElement('input'); input.type = 'range'; input.id = key;
    input.min = config.min; input.max = config.max; input.step = config.step || '1';
    header.append(label, output); wrap.append(header, input); parent.append(wrap);
    rangeControls.push({key, input, output, config});
    let timer = 0;
    const save = () => chrome.storage.sync.set({[key]: Number(input.value)});
    input.addEventListener('input', () => {
      settings[key] = Number(input.value); output.textContent = `${input.value}${config.unit}`;
      if (!timer) timer = setTimeout(() => { timer = 0; save(); }, 200);
    });
    input.addEventListener('change', () => { clearTimeout(timer); timer = 0; save(); });
  }
}
addRangeSliders(glowDetails, AMBIENT_SLIDERS);
watch.append(glowDetails);
controls.push({row:glowDetails, visible:s => s.ambient, displayOnly:true});
toggle(watch, {key:'speedControls', label:'Playback speed shortcuts'});
const speedHint = document.createElement('p'); speedHint.className = 'hint';
speedHint.textContent = 'A: 1.5× · S: slower · D: faster · R: normal speed';
watch.append(speedHint);
controls.push({row:speedHint, visible:s => s.speedControls, displayOnly:true});
toggle(watch, {key:'watchBelow', label:'Show chapters'});
toggle(watch, {key:'watchSimplify', label:'Simplify below video'});
toggle(watch, {key:'watchProducts', label:'Hide product links'});
toggle(watch, {key:'sidebar', label:'Hide recommendations'});
toggle(watch, {key:'endcards', label:'Hide end-of-video cards'});
group(watch, 'Simplify video details', ['watchAvatar','watchLikes','watchActions'], [
  ['watchAvatar','Hide creator picture'], ['watchLikes','Hide like count'], ['watchActions','Hide extra action buttons']
]);

const subtitles = section('Subtitles');
toggle(subtitles, {key:'watchCaptions', label:'Turn on by default'});
// These affect manually enabled captions too, so remain accessible when the
// automatic-on switch is off.
const subDetails = document.createElement('details'); subDetails.className = 'customize';
const subSummary = document.createElement('summary'); subSummary.textContent = 'Subtitle display'; subDetails.append(subSummary);
toggle(subDetails, {key:'watchWholeCaptions',label:'Complete lines when available'});
toggle(subDetails, {key:'watchCaptionStyle',label:'Centered with outline'});
toggle(subDetails, {key:'watchSmallCaptions',label:'Smaller text preset'});
const sizeWrap = document.createElement('div'); sizeWrap.className = 'size-setting';
const sizeLabel = document.createElement('label'); sizeLabel.htmlFor = 'caption-size'; sizeLabel.textContent = 'Subtitle size';
sizeValue = document.createElement('output'); sizeValue.htmlFor = 'caption-size';
const sizeHeader = document.createElement('div'); sizeHeader.className = 'size-header'; sizeHeader.append(sizeLabel, sizeValue);
sizeSlider = document.createElement('input'); sizeSlider.type = 'range'; sizeSlider.id = 'caption-size';
sizeSlider.min = '50'; sizeSlider.max = '200'; sizeSlider.step = '5';
let sizeSaveTimer = 0;
sizeSlider.addEventListener('input', () => {
  settings.captionSize = Number(sizeSlider.value); sizeValue.textContent = `${sizeSlider.value}%`;
  clearTimeout(sizeSaveTimer);
  sizeSaveTimer = setTimeout(() => chrome.storage.sync.set({ captionSize: settings.captionSize }), 200);
});
sizeSlider.addEventListener('change', () => {
  clearTimeout(sizeSaveTimer); chrome.storage.sync.set({ captionSize: Number(sizeSlider.value) });
});
const sizeHint = document.createElement('p'); sizeHint.className = 'hint';
sizeHint.textContent = '100% uses the selected preset; size also follows the player width.';
sizeWrap.append(sizeHeader, sizeSlider, sizeHint); subDetails.append(sizeWrap); subtitles.append(subDetails);
addRangeSliders(subDetails, CAPTION_POSITION_SLIDERS);

const comments = section('Comments');
toggle(comments, {key:'comments', invert:true, label:'Show comments'});
toggle(comments, {key:'cleanComments', label:'Simplify comments', visible:s => !s.comments});
const search = section('Search');
toggle(search, {key:'searchLean', label:'Hide native search extras'});
const searchHint = document.createElement('p'); searchHint.className = 'hint';
searchHint.textContent = 'Hides native search chips, badges, chapters and menus. Custom rows also hide the search header.';
search.append(searchHint);
const global = section('YouTube controls');
toggle(global, {key:'shorts',label:'Hide Shorts'});
toggle(global, {key:'autoplay',label:'Turn autoplay off'});
toggle(global, {key:'mixes',label:'Hide mixes'});
group(global, 'Simplify top bar', ['bell','create','mic'], [
  ['bell','Hide notifications'], ['create','Hide Create button'], ['mic','Hide voice search']
]);
chrome.storage.sync.get(defaults, saved => { settings = {...defaults, ...saved}; update(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [key, change] of Object.entries(changes)) settings[key] = change.newValue === undefined ? defaults[key] : change.newValue;
  update();
});
update();
