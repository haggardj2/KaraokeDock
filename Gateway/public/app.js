const singerNameInput = document.querySelector('#singerName');
const topActions = document.querySelector('.top-actions');
const profileButton = document.querySelector('#profileButton');
const profileButtonIcon = document.querySelector('#profileButtonIcon');
const profileMenu = document.querySelector('#profileMenu');
const profileImageButton = document.querySelector('#profileImageButton');
const manageHistoryButton = document.querySelector('#manageHistoryButton');
const manageHistoryDialog = document.querySelector('#manageHistoryDialog');
const closeManageHistoryDialog = document.querySelector('#closeManageHistoryDialog');
const manageHistoryStatus = document.querySelector('#manageHistoryStatus');
const editNameButton = document.querySelector('#editNameButton');
const logoutButton = document.querySelector('#logoutButton');
const themeChoiceButtons = [...document.querySelectorAll('[data-theme-choice]')];
const venueThemeSwatch = document.querySelector('#venueThemeSwatch');
const searchInput = document.querySelector('#searchInput');
const clearSearchButton = document.querySelector('#clearSearchButton');
const filterToggle = document.querySelector('#filterToggle');
const searchFiltersEl = document.querySelector('#searchFilters');
const sourceFilterGroup = document.querySelector('#sourceFilterGroup');
const resultsEl = document.querySelector('#results');
const pageTabs = [...document.querySelectorAll('.page-tab')];
const pagePanels = [...document.querySelectorAll('.page-panel')];
const closedPage = document.querySelector('#closedPage');
const artistInitials = document.querySelector('#artistInitials');
const artistList = document.querySelector('#artistList');
const artistSongsHeader = document.querySelector('#artistSongsHeader');
const artistSongsTitle = document.querySelector('#artistSongsTitle');
const artistSongs = document.querySelector('#artistSongs');
const backToArtistsButton = document.querySelector('#backToArtistsButton');
const songInitials = document.querySelector('#songInitials');
const songResults = document.querySelector('#songResults');
const queueEl = document.querySelector('#queue');
const messageEl = document.querySelector('#message');
const queueFooter = document.querySelector('#queueFooter');
const queueFooterSummary = document.querySelector('#queueFooterSummary');
const queueFooterLabel = document.querySelector('#queueFooterLabel');
const queueFooterBadge = document.querySelector('#queueFooterBadge');
const singingAs = document.querySelector('#singingAs');
const singingAsName = document.querySelector('#singingAsName');
const queueDialog = document.querySelector('#queueDialog');
const closeQueueDialog = document.querySelector('#closeQueueDialog');
const openHistoryDialogButton = document.querySelector('#openHistoryDialog');
const historyDialog = document.querySelector('#historyDialog');
const closeHistoryDialog = document.querySelector('#closeHistoryDialog');
const historyList = document.querySelector('#historyList');
const versionDialog = document.querySelector('#versionDialog');
const versionDialogTitle = document.querySelector('#versionDialogTitle');
const versionList = document.querySelector('#versionList');
const closeVersionDialog = document.querySelector('#closeVersionDialog');
const versionLyricsButton = document.querySelector('#versionLyricsButton');
const nameDialog = document.querySelector('#nameDialog');
const nameDialogInput = document.querySelector('#nameDialogInput');
const nameDialogError = document.querySelector('#nameDialogError');
const nameDialogSave = document.querySelector('#nameDialogSave');
const lyricsDialog = document.querySelector('#lyricsDialog');
const lyricsDialogTitle = document.querySelector('#lyricsDialogTitle');
const lyricsContent = document.querySelector('#lyricsContent');
const closeLyricsDialog = document.querySelector('#closeLyricsDialog');
const optionsDialog = document.querySelector('#optionsDialog');
const optionsDialogTitle = document.querySelector('#optionsDialogTitle');
const optionsDialogBody = document.querySelector('#optionsDialogBody');
const closeOptionsDialog = document.querySelector('#closeOptionsDialog');
const exportHistoryButton = document.querySelector('#exportHistoryButton');
const importHistoryButton = document.querySelector('#importHistoryButton');
const historyImportInput = document.querySelector('#historyImportInput');
const profileImageDialog = document.querySelector('#profileImageDialog');
const closeProfileImageDialog = document.querySelector('#closeProfileImageDialog');
const profileImagePreview = document.querySelector('#profileImagePreview');
const profileImageInput = document.querySelector('#profileImageInput');
const uploadProfileImageButton = document.querySelector('#uploadProfileImageButton');
const removeProfileImageButton = document.querySelector('#removeProfileImageButton');
const saveProfileCropButton = document.querySelector('#saveProfileCropButton');
const profileImageStatus = document.querySelector('#profileImageStatus');

const singerUuidKey = 'karaokedock.gateway.singerUuid';
const singerNameKey = 'karaokedock.gateway.singerName';
let lastQueueItems = [];
let keyAdjustments = new Map();
let recentlyAdded = new Set();
let draggedQueueId = null;
let toastTimer = null;
let currentArtistPrefix = '#';
let currentSongPrefix = '#';
let artistListScrollY = 0;
let activeVersionLyricsTrack = null;
let singerProfile = null;
let profileCropper = null;
let profileDraft = null;
let profileEditorGeneration = 0;
let profileEditorLoading = false;
let profileEditorSaving = false;
let profileResizeTimer = null;
// Search filters, as on the Station's Requests page: source, which field, and file format.
const searchFilters = { source: 'all', field: 'all', kind: 'all' };
let publicSettings = {
  localEnabled: true,
  externalEnabled: true,
  requestAcceptance: 'local',
  localBrowseEnabled: true,
  stationConnected: false,
};

function normalizePublicSettings(settings = {}) {
  return {
    ...publicSettings,
    ...settings,
    requestAcceptance: settings.requestAcceptance === 'disabled' || settings.requestAcceptance === 'external'
      ? settings.requestAcceptance
      : 'local',
    localEnabled: settings.localEnabled !== false,
    externalEnabled: settings.externalEnabled !== false,
    localBrowseEnabled: settings.localBrowseEnabled !== false,
    karafunEnabled: settings.karafunEnabled === true,
    stationConnected: settings.stationConnected === true,
  };
}

function requestsAreClosed() {
  return publicSettings.requestAcceptance === 'disabled' ||
    (!publicSettings.localEnabled && !publicSettings.externalEnabled && !publicSettings.karafunEnabled) ||
    !publicSettings.stationConnected;
}

function getSingerUuid() {
  let value = localStorage.getItem(singerUuidKey);
  if (!value) {
    value = crypto.randomUUID();
    localStorage.setItem(singerUuidKey, value);
  }
  return value;
}

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle('error', isError);
}

function showToast(text) {
  let toast = document.querySelector('#toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.append(toast);
  }
  toast.textContent = text;
  toast.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3600);
}

function closeRequestPopups() {
  if (optionsDialog.open) optionsDialog.close();
  if (versionDialog.open) versionDialog.close();
}

function singerName() {
  return singerNameInput.value.trim();
}

function requireSingerName() {
  const name = singerName();
  if (validateSingerName(name).valid) return name;
  openNameDialog();
  return '';
}

function validateSingerName(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    return { valid: false, message: 'Enter your first name and at least a last initial.' };
  }
  if (!/[A-Za-z]/.test(parts[0]) || !/[A-Za-z]/.test(parts[1])) {
    return { valid: false, message: 'Use letters for your first name and last initial or last name.' };
  }
  return { valid: true, message: '' };
}

function saveSingerName(name) {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  const validation = validateSingerName(trimmed);
  nameDialogError.textContent = validation.message;
  if (!validation.valid) return false;
  singerNameInput.value = trimmed;
  localStorage.setItem(singerNameKey, trimmed);
  updateProfileButton();
  loadSingerProfile().catch(() => {});
  refreshQueue().catch(() => {});
  return true;
}

function updateProfileButton() {
  profileButton.setAttribute('aria-label', `${singerName() || 'Singer'}: profile menu`);
  singingAs.hidden = !singerName();
  singingAsName.textContent = singerName();
  renderSingerProfile();
}

function singerInitials() {
  return singerName().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => [...part][0]).join('').toUpperCase() || '?';
}

function renderSingerProfile() {
  const profile = singerProfile?.profile;
  const imageUrl = profile?.imageUrl || null;
  profileButtonIcon.replaceChildren();
  if (imageUrl) {
    const buttonImage = document.createElement('img');
    buttonImage.className = 'profile-button-avatar';
    buttonImage.src = imageUrl;
    buttonImage.alt = '';
    buttonImage.style.objectPosition = `${profile.focusX}% ${profile.focusY}%`;
    if (profile.crop) {
      const { x, y, width, height } = profile.crop;
      Object.assign(buttonImage.style, {
        position: 'absolute',
        left: `${-100 * x / width}%`,
        top: `${-100 * y / height}%`,
        width: `${10000 / width}%`,
        height: `${10000 / height}%`,
        maxWidth: 'none',
        objectFit: 'fill',
      });
    }
    buttonImage.addEventListener('error', () => {
      if (buttonImage.parentNode === profileButtonIcon) profileButtonIcon.textContent = singerInitials();
    });
    profileButtonIcon.append(buttonImage);
  } else {
    profileButtonIcon.textContent = singerInitials();
  }
}

async function loadSingerProfile() {
  const name = singerName();
  if (!validateSingerName(name).valid) {
    singerProfile = null;
    renderSingerProfile();
    return;
  }
  const params = new URLSearchParams({ name, singerUuid: getSingerUuid() });
  const response = await fetch(`/api/singers/self/profile?${params.toString()}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not load profile image');
  const data = await response.json();
  if (name !== singerName() || params.get('singerUuid') !== getSingerUuid()) return;
  singerProfile = data;
  renderSingerProfile();
}

function loadProfileImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load this image. Choose another image or try again.'));
    image.src = url;
  });
}

function profileEditorError(error) {
  return error instanceof Error ? error.message : 'Could not load this image. Choose another image or try again.';
}

async function prepareProfileUpload(file) {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Choose a PNG, JPEG, WebP, or GIF image.');
  if (file.size > 30 * 1024 * 1024) throw new Error('Choose an image smaller than 30 MiB.');
  const url = URL.createObjectURL(file);
  try {
    const image = await loadProfileImage(url);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    let width = Math.max(1, Math.round(image.naturalWidth * scale));
    let height = Math.max(1, Math.round(image.naturalHeight * scale));
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    for (let attempt = 0; attempt < 8; attempt++) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image resizing is unavailable in this browser.');
      if (mime === 'image/jpeg') {
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(image, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, 0.88));
      if (!blob) throw new Error('Could not prepare this image.');
      if (blob.size <= 2 * 1024 * 1024) return { blob, width, height };
      width = Math.max(1, Math.floor(width * 0.8));
      height = Math.max(1, Math.floor(height * 0.8));
    }
    throw new Error('Could not resize this image within the 2 MiB upload limit.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function updateProfileEditorControls() {
  const busy = profileEditorLoading || profileEditorSaving;
  profileImagePreview.inert = busy;
  uploadProfileImageButton.disabled = busy;
  removeProfileImageButton.disabled = busy;
  closeProfileImageDialog.disabled = profileEditorSaving;
  saveProfileCropButton.disabled = busy || (!profileDraft?.remove && (!profileCropper || profileImagePreview.dataset.ready !== 'true'));
  removeProfileImageButton.hidden = (!profileDraft?.url && !singerProfile?.profile?.imageUrl) || profileDraft?.remove === true;
  uploadProfileImageButton.textContent = profileDraft?.url ? 'Change Image' : 'Upload Image';
}

function destroyProfileCropper() {
  profileCropper?.destroy();
  profileCropper = null;
  profileImagePreview.replaceChildren();
  profileImagePreview.hidden = true;
  profileImagePreview.dataset.ready = 'false';
}

function discardProfileDraft() {
  profileEditorGeneration++;
  clearTimeout(profileResizeTimer);
  destroyProfileCropper();
  if (profileDraft?.blobUrl) URL.revokeObjectURL(profileDraft.blobUrl);
  profileDraft = null;
  profileEditorLoading = false;
  profileImageInput.value = '';
}

function profileCropPoints() {
  if (!profileCropper || !profileDraft) return null;
  const points = profileCropper.get().points.map(Number);
  const x1 = Math.max(0, Math.min(profileDraft.width - 1, points[0]));
  const y1 = Math.max(0, Math.min(profileDraft.height - 1, points[1]));
  const x2 = Math.min(profileDraft.width, Math.max(x1 + 1, points[2]));
  const y2 = Math.min(profileDraft.height, Math.max(y1 + 1, points[3]));
  const x = x1 / profileDraft.width * 100;
  const y = y1 / profileDraft.height * 100;
  return {
    x,
    y,
    width: Math.min(100 - x, (x2 - x1) / profileDraft.width * 100),
    height: Math.min(100 - y, (y2 - y1) / profileDraft.height * 100),
  };
}

async function bindProfileCropper(generation) {
  destroyProfileCropper();
  if (!profileDraft?.url || !profileImageDialog.open) return;
  profileImagePreview.hidden = false;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (generation !== profileEditorGeneration || !profileImageDialog.open) return;
  const editor = profileImagePreview.parentElement;
  const sideBySide = window.matchMedia('(max-height: 440px) and (min-width: 420px)').matches;
  const editorStyle = getComputedStyle(editor);
  const spacing = parseFloat(editorStyle.paddingTop) + parseFloat(editorStyle.paddingBottom) +
    4 * parseFloat(editorStyle.gap) + 56;
  const reserve = profileImageDialog.querySelector('.dialog-header').offsetHeight + (sideBySide
    ? 80
    : profileImageStatus.offsetHeight + editor.querySelector('.profile-image-actions').offsetHeight +
      saveProfileCropButton.offsetHeight + spacing);
  const availableHeight = (window.visualViewport?.height || window.innerHeight) - reserve;
  const boundary = Math.max(24, Math.floor(Math.min(profileImagePreview.clientWidth, availableHeight, 360)));
  const viewport = Math.max(16, Math.floor(boundary * 0.78));
  const cropper = new window.Croppie(profileImagePreview, {
    boundary: { width: boundary, height: boundary },
    viewport: { width: viewport, height: viewport, type: 'circle' },
    enableCrossOrigin: false,
    enableExif: false,
    useCanvas: false,
    enforceBoundary: true,
    showZoomer: true,
  });
  profileCropper = cropper;
  const { width, height, crop } = profileDraft;
  const side = Math.min(width, height);
  const focusX = singerProfile?.profile?.focusX ?? 50;
  const focusY = singerProfile?.profile?.focusY ?? 50;
  const points = crop
    ? [crop.x * width / 100, crop.y * height / 100, (crop.x + crop.width) * width / 100, (crop.y + crop.height) * height / 100]
    : [(width - side) * focusX / 100, (height - side) * focusY / 100,
      (width - side) * focusX / 100 + side, (height - side) * focusY / 100 + side];
  await cropper.bind({ url: profileDraft.url, points });
  if (generation !== profileEditorGeneration || profileCropper !== cropper) return;
  profileImagePreview.dataset.ready = 'true';
  const zoom = profileImagePreview.querySelector('.cr-slider');
  zoom?.setAttribute('aria-label', 'Image zoom');
}

async function openProfileEditor() {
  if (!requireSingerName()) return;
  discardProfileDraft();
  profileImageDialog.showModal();
  profileEditorLoading = true;
  profileImageStatus.textContent = 'Loading image…';
  updateProfileEditorControls();
  const generation = profileEditorGeneration;
  try {
    await loadSingerProfile();
    if (generation !== profileEditorGeneration) return;
    const profile = singerProfile?.profile;
    if (profile?.imageUrl) {
      const image = await loadProfileImage(profile.imageUrl);
      if (generation !== profileEditorGeneration) return;
      profileDraft = { url: profile.imageUrl, width: image.naturalWidth, height: image.naturalHeight, crop: profile.crop };
      await bindProfileCropper(generation);
    }
    if (generation === profileEditorGeneration) {
      profileImageStatus.textContent = profileDraft ? 'Drag the image and use zoom, then Save Crop.' : 'Choose an image to crop.';
    }
  } catch (error) {
    if (generation === profileEditorGeneration) {
      destroyProfileCropper();
      profileImageStatus.textContent = profileEditorError(error);
    }
  } finally {
    if (generation === profileEditorGeneration) {
      profileEditorLoading = false;
      updateProfileEditorControls();
    }
  }
}

async function selectProfileImage(file) {
  if (!file || profileEditorSaving) return;
  const generation = ++profileEditorGeneration;
  profileEditorLoading = true;
  profileImageStatus.textContent = 'Preparing image…';
  updateProfileEditorControls();
  try {
    const upload = await prepareProfileUpload(file);
    if (generation !== profileEditorGeneration) return;
    destroyProfileCropper();
    if (profileDraft?.blobUrl) URL.revokeObjectURL(profileDraft.blobUrl);
    const blobUrl = URL.createObjectURL(upload.blob);
    profileDraft = { ...upload, blobUrl, url: blobUrl };
    await bindProfileCropper(generation);
    if (generation === profileEditorGeneration) profileImageStatus.textContent = 'Drag the image and use zoom, then Save Crop.';
  } catch (error) {
    if (generation === profileEditorGeneration) profileImageStatus.textContent = profileEditorError(error);
  } finally {
    if (generation === profileEditorGeneration) {
      profileEditorLoading = false;
      profileImageInput.value = '';
      updateProfileEditorControls();
    }
  }
}

async function profileResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Could not save profile picture.');
  return data;
}

async function saveProfileCrop() {
  if (profileEditorLoading || profileEditorSaving || !profileDraft) return;
  const crop = profileDraft.remove ? null : profileCropPoints();
  if (!profileDraft.remove && !crop) return;
  profileEditorSaving = true;
  updateProfileEditorControls();
  profileImageStatus.textContent = 'Saving…';
  const name = singerName();
  const singerUuid = getSingerUuid();
  const params = new URLSearchParams({ name, singerUuid });
  try {
    if (profileDraft.remove) {
      singerProfile = await profileResponse(await fetch(`/api/singers/self/profile/image?${params}`, { method: 'DELETE' }));
    } else {
      if (profileDraft.blob) {
        singerProfile = await profileResponse(await fetch(`/api/singers/self/profile/image?${params}`, {
          method: 'POST',
          headers: { 'Content-Type': profileDraft.blob.type },
          body: profileDraft.blob,
        }));
        profileDraft.blob = null;
      }
      singerProfile = await profileResponse(await fetch('/api/singers/self/profile/focus', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, singerUuid, crop, focusX: crop.x + crop.width / 2, focusY: crop.y + crop.height / 2 }),
      }));
    }
    renderSingerProfile();
    profileImageDialog.close();
    showToast('Profile picture saved.');
  } catch (error) {
    renderSingerProfile();
    profileImageStatus.textContent = `${profileEditorError(error)} Your crop is still here; try Save Crop again.`;
  } finally {
    profileEditorSaving = false;
    updateProfileEditorControls();
  }
}

function resizeProfileEditor() {
  clearTimeout(profileResizeTimer);
  profileResizeTimer = setTimeout(async () => {
    if (!profileImageDialog.open || profileEditorLoading || profileEditorSaving || !profileCropper) return;
    profileDraft.crop = profileCropPoints();
    const generation = ++profileEditorGeneration;
    profileEditorLoading = true;
    updateProfileEditorControls();
    try {
      await bindProfileCropper(generation);
    } catch (error) {
      if (generation === profileEditorGeneration) profileImageStatus.textContent = profileEditorError(error);
    } finally {
      if (generation === profileEditorGeneration) {
        profileEditorLoading = false;
        updateProfileEditorControls();
      }
    }
  }, 150);
}

function openNameDialog() {
  nameDialogInput.value = singerName();
  nameDialogError.textContent = '';
  if (!nameDialog.open) nameDialog.showModal();
  setTimeout(() => nameDialogInput.focus(), 50);
}

function renderEmpty(target, text) {
  target.replaceChildren();
  const empty = document.createElement('p');
  empty.className = 'empty';
  empty.textContent = text;
  target.append(empty);
}

function initialOptions() {
  return ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
}

// Letters with songs, from the Gateway; until they load every letter is offered.
async function loadBrowseLetters(mode) {
  const response = await fetch(`/api/browse/letters?mode=${mode}`);
  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  return Array.isArray(body?.letters) ? body.letters : null;
}

// Keep the current letter if it has songs; otherwise prefer '#', then the first letter that does.
function pickInitial(letters, current) {
  if (!letters?.length || letters.includes(current)) return current;
  return letters.includes('#') ? '#' : letters[0];
}

function renderInitialSelector(target, activeValue, onSelect, available = null) {
  target.replaceChildren();
  if (target.tagName === 'SELECT') {
    target.className = 'initial-selector browse-letter-select';
    for (const value of initialOptions()) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      option.disabled = Boolean(available) && !available.includes(value);
      target.append(option);
    }
    target.value = activeValue;
    target.onchange = () => onSelect(target.value);
    return;
  }
  for (const value of initialOptions()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `initial-button ${value === activeValue ? 'active' : ''}`;
    button.textContent = value;
    button.setAttribute('aria-pressed', String(value === activeValue));
    button.disabled = Boolean(available) && !available.includes(value);
    button.addEventListener('click', () => onSelect(value));
    target.append(button);
  }
}

function setPage(page, options = {}) {
  const { reload = true } = options;
  if (requestsAreClosed()) {
    pageTabs.forEach((tab) => {
      tab.classList.remove('active');
      tab.setAttribute('aria-selected', 'false');
    });
    pagePanels.forEach((panel) => {
      panel.hidden = panel !== closedPage;
    });
    setMessage('');
    return;
  }

  const browseAvailable = publicSettings.localEnabled && publicSettings.localBrowseEnabled;
  const nextPage = browseAvailable ? page : 'search';
  pageTabs.forEach((tab) => {
    const active = tab.dataset.page === nextPage;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  pagePanels.forEach((panel) => {
    panel.hidden = panel.id !== `${nextPage === 'search' ? 'search' : nextPage === 'artists' ? 'artist' : 'song'}Page`;
  });
  setMessage('');
  updateSearchPlaceholder(nextPage);
  if (reload && nextPage === 'artists') loadArtists(currentArtistPrefix).catch((err) => setMessage(err.message, true));
  if (reload && nextPage === 'songs') loadSongs(currentSongPrefix).catch((err) => setMessage(err.message, true));
  if (reload && nextPage === 'search' && searchInput.value.trim()) search().catch((err) => setMessage(err.message, true));
}

// The shared search box searches on Search and filters the Artists / Songs lists.
function updateSearchPlaceholder(page) {
  const label = page === 'artists' ? 'Filter artists…' : page === 'songs' ? 'Filter song titles…' : 'Search local library & Online…';
  searchInput.placeholder = label;
  searchInput.setAttribute('aria-label', page === 'search' ? 'Search songs' : label.replace('…', ''));
  // Filters only apply to Search; Artists and Songs are already narrowed lists.
  filterToggle.hidden = page !== 'search';
  if (page !== 'search') searchFiltersEl.hidden = true;
  filterToggle.setAttribute('aria-expanded', String(!searchFiltersEl.hidden));
  renderSearchFilters();
}

function runActiveQuery() {
  const page = getActivePage();
  const task = page === 'artists' ? loadArtists() : page === 'songs' ? loadSongs() : search();
  task.catch((err) => setMessage(err.message, true));
}

// Browse loads can overlap while the singer types; only the newest may render.
let browseRequest = 0;

function getActivePage() {
  return pageTabs.find((tab) => tab.classList.contains('active'))?.dataset.page || 'search';
}

function trackLabel(track) {
  return [track.artist, track.title].filter(Boolean).join(' - ') || track.title || 'Untitled';
}

function groupTracks(tracks) {
  const groups = new Map();
  for (const track of tracks) {
    const key = normalizedGroupKey(track);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(track);
  }
  return [...groups.values()].sort((a, b) => compareTracks(a[0], b[0]));
}

function compareText(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base', numeric: true });
}

function compareTracks(a, b) {
  return (
    compareText(a.artist || '', b.artist || '') ||
    compareText(a.title || '', b.title || '') ||
    compareText(versionLabel(a), versionLabel(b)) ||
    compareText(a.id, b.id)
  );
}

function normalizedGroupKey(track) {
  return `${track.artist || ''}///${track.title || ''}`.toLowerCase().replace(/\s+/g, ' ').trim();
}

function isExternalTrack(track) {
  return Boolean(track.externalUrl) || track.source === 'karaoke-nerds' || String(track.id || '').startsWith('external:');
}

function trackKey(track) {
  return `${isExternalTrack(track) ? 'external' : 'local'}-${track.id}`;
}

function dedupeTracks(tracks) {
  const seen = new Set();
  return tracks.filter((track) => {
    const key = isExternalTrack(track)
      ? `external:${String(track.externalUrl || track.id || '').trim().toLowerCase().replace(/\/+$/, '')}`
      : `local:${track.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function versionLabel(track) {
  return track.discId || track.brand || '';
}

function isKarafunUrl(url) {
  return /^karafun:\d+$/.test(String(url || ''));
}

function isKarafunTrack(track) {
  return track.source === 'karafun' || isKarafunUrl(track.externalUrl);
}

// Karaoke Nerds' mascot, cropped round from their logo; marks online (Karaoke Nerds) songs.
function karaokeNerdsIcon(size = 14) {
  const img = document.createElement('img');
  img.className = 'source-icon karaoke-nerds-icon';
  img.src = '/karaoke-nerds.png';
  img.alt = '';
  img.width = size;
  img.height = size;
  return img;
}

function sourceLabel(track) {
  if (isKarafunTrack(track)) return 'KaraFun';
  return isExternalTrack(track) ? 'Online' : '';
}

// KaraFun's logo (same artwork as the web app's KarafunLogo), used to tag KaraFun songs.
const KARAFUN_PINK = '#e20d83';
const KARAFUN_LOGO_PATHS = [
  ['M10.037 28.613c0 2.99 1.344 3.86 2.099 4.094v1.44c-.871.488-2.184.896-5.823.896C3.09 35.04 1.796 34.66 1 34.049v-1.413c.97-.286 1.521-1.052 1.86-4.253.215-2.214.317-4.437.307-6.662 0-2.336-.017-9.386-.296-11.69C2.414 6.274 2.26 5.697 1 5.248V3.82c1.664-.522 3.307-.652 5.197-.652 1.89 0 3.654.1 5.41.652l-.022 1.428c-.652 0-1.555-.144-1.555 1.953v12.08h.432s6.684-10.674 7-11.474c.388-.87.194-1.89-.486-2.554V3.82a21.621 21.621 0 0 1 5.33-.652c1.257 0 3.458.12 5.025.652v1.428c-2.269-.031-3.581 1.953-3.581 1.953-.553.706-8.006 12.265-8.234 12.694 8.355 3.523 10.114 13.47 15.612 13.47 1.494 0 2.249-.6 2.249-.6l.713.72c-.427 2.686-3.508 5.71-7.087 5.71-8.491 0-10.932-13.744-16.966-13.744', false],
  ['M43.137 23.15c-1.235.446-1.999-.257-1.999-4.358l.02-3.86c0-5.775-4.035-6.622-6.393-6.622-4.144 0-7.927 1.97-7.927 5.243a2.435 2.435 0 0 0 .685 1.738c.45.465 1.066.728 1.71.733 1.487 0 2.183-.794 2.183-1.695a1.528 1.528 0 0 0-.543-1.276 1.81 1.81 0 0 1 1.761-1.392c2.007 0 1.968 1.898 1.946 3.027-.003.111-.005.214-.005.308v1.902c-6.106-.093-8.676 3.388-8.676 6.122 0 3.813 2.49 5.507 4.984 5.507 2.982 0 4.922-2.224 4.922-2.224.857 1.216 1.572 2.224 2.61 2.224.33 0 2.243-1.655 5.285-4.699l-.563-.678Zm-9.714 1.103c-.871 0-1.29-1.079-1.29-2.08a2.4 2.4 0 0 1 .7-1.767 2.377 2.377 0 0 1 1.76-.698s.062.964.062 1.81c0 1.155-.092 2.735-1.232 2.735Z', true],
  ['M88.443 7.609c0 1.072.728 2.131 2.259 2.131 1.613 0 2.426-1.42 2.426-3.059 0-2.604-2.235-4.977-6.308-4.977-3.2 0-6.485 1.64-6.485 6.225 0 2.263.565 3.847.565 5.758 0 1.287-1.174 1.67-2.41 1.67v3.974h2.64l.418 12.558c0 2.607-.934 3.342-2.128 3.342a2.416 2.416 0 0 1-1.344-.471l-.432.805c.917 1.592 3.154 3.233 5.668 3.233 3.023 0 5.861-1.897 5.861-5.913 0-3.364-1.14-10.907-1.392-13.553h3.714v-4.263l-4.08.147c-.035-1.22-.576-7.046-.576-8.764 0-1.108.67-1.602 1.405-1.602a1.13 1.13 0 0 1 1.165.95c-.486.205-.971.915-.971 1.809', false],
  ['M101.115 19.663c0 1.54.089 3.928 1.698 3.928 2.157 0 1.856-3.62 1.856-5.47 0-1.272.017-3.447-.119-4.68-.092-.835-.657-1.087-1.172-1.145l-.543-1.265c2.732-1.682 6.308-2.621 7.455-2.621 1.148 0 1.24.766 1.24 1.83 0 1.236-.061 2.756-.061 3.99v7.735c0 1.992.728 2.47 1.393 2.522l.352.896c-.357.613-6.366 3.02-7.036 3.02-.813 0-.847-.706-1.371-2.312-.565.425-2.613 2.312-5.131 2.312-6.235 0-5.214-5.78-5.214-11.562 0-3.683-.35-4.374-1.456-4.552l-.54-1.258c3.432-1.901 6.176-2.621 7.336-2.621.839 0 1.305.502 1.305 1.464l.008 9.79Zm22.233 1.871c0 4.774.383 5.106 1.162 5.285v1.086a24.78 24.78 0 0 1-4.935.622c-.97 0-3.608-.15-4.952-.593v-1.086c.697.08 1.987-.134 1.987-3.418v-8.3c0-2.458-.689-2.758-1.344-2.827l-.546-1.264c4.05-2.285 6.476-2.602 7.279-2.602 1.276 0 1.092 1.652 1.232 3.197 2.912-2.13 4.076-3.197 6.024-3.197 4.637 0 4.746 4.882 4.746 7.54 0 1.309.024 4.927.024 6.716 0 1.79-.07 4.277 1.975 4.15v1.091c-1.06.325-2.996.593-4.995.593a28.114 28.114 0 0 1-4.891-.622v-1.086c.63-.093 1.186-.57 1.186-3.711v-3.633c-.015-2.604-.313-5.27-2.169-5.27-1.922 0-1.776 2.658-1.776 4.394l-.007 2.934Z', false],
  ['M77.52 23.15c-1.234.446-1.996-.257-1.996-4.358l-.005-3.86c0-5.775-4.035-6.622-6.395-6.622-4.144 0-7.924 1.97-7.924 5.243a2.435 2.435 0 0 0 .684 1.738c.45.465 1.066.728 1.71.733 1.488 0 2.184-.794 2.184-1.695.037-.486-.16-.96-.529-1.276a1.807 1.807 0 0 1 1.761-1.392c2.006 0 1.968 1.9 1.945 3.03-.002.11-.004.212-.004.305v1.909c-6.109-.093-8.678 3.388-8.678 6.122 0 3.814 2.492 5.508 4.983 5.508 2.994 0 4.923-2.224 4.923-2.224.859 1.216 1.572 2.224 2.613 2.224.327 0 2.24-1.655 5.284-4.7l-.556-.686Zm-9.711 1.103c-.871 0-1.291-1.079-1.291-2.08-.019-.661.235-1.3.7-1.767a2.377 2.377 0 0 1 1.76-.698s.06.964.06 1.81c0 1.155-.09 2.735-1.23 2.735Z', true],
  ['M46.15 16.331c0-3.173-.21-3.867-1.35-4.035l-.547-1.265c3.61-2.109 6.337-2.624 7.102-2.624 1.028 0 1.08.732 1.137 1.113.097.64.258 1.84.299 2.175 1.193-1.562 2.295-3.432 4.534-3.432a2.92 2.92 0 0 1 2.105.868c.557.563.864 1.328.853 2.123 0 1.99-1.323 3.39-2.968 3.39a5.996 5.996 0 0 1-2.612-.59c-.631 0-1.31.439-1.82 1.066v7.812c0 1.917.243 4.15 1.997 3.92v1.092c-.927.332-3.096.59-5.219.59-1.322 0-4.304-.126-5.505-.59v-1.096c1.29.205 1.994-1.07 1.994-3.635V16.33Z', false],
];

function karafunLogo(height = 13) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'KaraFun');
  svg.setAttribute('viewBox', '0 1 136 39');
  svg.setAttribute('height', String(height));
  svg.setAttribute('fill', KARAFUN_PINK);
  svg.classList.add('karafun-logo');
  for (const [d, evenOdd] of KARAFUN_LOGO_PATHS) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    if (evenOdd) {
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('clip-rule', 'evenodd');
    }
    svg.append(path);
  }
  return svg;
}

// Fills el with a track's source: the KaraFun logo, or the icon and label for other online songs.
function appendSourceLabel(el, track) {
  if (isKarafunTrack(track)) {
    el.append(karafunLogo());
    return;
  }
  el.append(karaokeNerdsIcon(), ` ${sourceLabel(track)}`);
}

// Like appendSourceLabel, followed by the other text parts joined with " · ".
function appendSourceMeta(el, track, parts) {
  const rest = parts.filter(Boolean);
  if (isExternalTrack(track)) {
    appendSourceLabel(el, track);
    if (rest.length) el.append(` · ${rest.join(' · ')}`);
  } else {
    el.append(rest.join(' · '));
  }
}

function displayVersionLabel(track) {
  return versionLabel(track) || 'Version';
}

function isActiveStatus(status) {
  return ['playing', 'queued', 'pending', 'delivered'].includes(String(status || '').toLowerCase());
}

function isCompletedHistorySong(song) {
  return !isActiveStatus(song.status);
}

function canRecallHistorySong(song) {
  return isCompletedHistorySong(song) && Boolean(song.track?.trackId || song.track?.url);
}

async function externalTrackIdForUrl(url) {
  const bytes = new TextEncoder().encode(url);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `external:knerds:${hex.slice(0, 24)}`;
}

function logoutProfile() {
  localStorage.removeItem(singerNameKey);
  localStorage.removeItem(singerUuidKey);
  singerNameInput.value = '';
  lastQueueItems = [];
  singerProfile = null;
  updateProfileButton();
  renderQueue();
  updateQueueFooter();
  setMessage('Logged out.');
  openNameDialog();
}

function safeHistoryFilename(name) {
  return `${name.trim().replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'singer-history'}.kd`;
}

function downloadJsonFile(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function loadPublicConfig() {
  const response = await fetch('/api/public/config', { cache: 'no-store' });
  if (!response.ok) return;
  const config = await response.json();
  if (config.settings) publicSettings = normalizePublicSettings(config.settings);
  window.KaraokeTheme.setVenue(config.settings?.theme);
  renderThemePicker();
  updateRequestPageVisibility();
}

function renderThemePicker() {
  const choice = window.KaraokeTheme.choice();
  venueThemeSwatch.dataset.themeScope = window.KaraokeTheme.venue();
  for (const button of themeChoiceButtons) {
    button.setAttribute('aria-checked', String(button.dataset.themeChoice === choice));
  }
}

async function applyRequestClosedResponse(response) {
  if (response.status !== 403 && response.status !== 503) return false;
  let body = null;
  try {
    body = await response.clone().json();
  } catch {
    body = null;
  }
  const closed = body?.code === 'REQUESTS_DISABLED' || body?.code === 'STATION_UNAVAILABLE' ||
    String(body?.error || '').toLowerCase().includes('requests are currently disabled') ||
    String(body?.error || '').toLowerCase().includes('station is not connected');
  if (!closed) return false;
  publicSettings = normalizePublicSettings({
    ...(body?.settings || {}),
    requestAcceptance: body?.code === 'REQUESTS_DISABLED' ? 'disabled' : body?.settings?.requestAcceptance,
    stationConnected: body?.code === 'STATION_UNAVAILABLE' ? false : body?.settings?.stationConnected,
  });
  updateRequestPageVisibility();
  return true;
}

function updateRequestPageVisibility() {
  const requestsClosed = requestsAreClosed();
  const showBrowse = publicSettings.localEnabled && publicSettings.localBrowseEnabled && !requestsClosed;
  document.body.classList.toggle('requests-closed', requestsClosed);
  topActions.hidden = requestsClosed;
  queueFooter.hidden = requestsClosed;
  if (requestsClosed) {
    setProfileMenu(false);
    if (queueDialog.open) queueDialog.close();
    if (historyDialog.open) historyDialog.close();
    if (nameDialog.open) nameDialog.close();
    closeRequestPopups();
    document.querySelector('.page-tabs').hidden = true;
    pageTabs.forEach((tab) => {
      tab.hidden = true;
      tab.classList.remove('active');
      tab.setAttribute('aria-selected', 'false');
    });
    pagePanels.forEach((panel) => {
      panel.hidden = panel !== closedPage;
    });
    setMessage('');
    return;
  }

  document.querySelector('.page-tabs').hidden = false;
  closedPage.hidden = false;
  pageTabs.forEach((tab) => {
    if (tab.dataset.page === 'artists' || tab.dataset.page === 'songs') {
      tab.hidden = !showBrowse;
    } else {
      tab.hidden = false;
    }
  });
  setPage(showBrowse ? getActivePage() : 'search', { reload: false });
}

// Search runs as the singer types; only the newest request may render its results.
let searchRequest = 0;
let searchTimer = null;

function renderSearchFilters() {
  const sources = { local: publicSettings.localEnabled, online: publicSettings.externalEnabled, karafun: publicSettings.karafunEnabled };
  const enabledSources = Object.values(sources).filter(Boolean).length;
  sourceFilterGroup.hidden = enabledSources < 2;
  for (const chip of sourceFilterGroup.querySelectorAll('.filter-chip')) {
    if (chip.dataset.value !== 'all') chip.hidden = !sources[chip.dataset.value];
    if (chip.dataset.value === 'karafun' && !chip.firstChild) chip.append(karafunLogo(14));
  }
  if (enabledSources < 2 || (searchFilters.source !== 'all' && !sources[searchFilters.source])) searchFilters.source = 'all';
  // Online and KaraFun songs have no file format; that filter applies to the local library.
  const onlineOnly = searchFilters.source === 'online' || searchFilters.source === 'karafun' || !publicSettings.localEnabled;
  for (const group of searchFiltersEl.querySelectorAll('[data-filter]')) {
    const name = group.dataset.filter;
    for (const chip of group.querySelectorAll('.filter-chip')) {
      const active = chip.dataset.value === searchFilters[name];
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
      chip.disabled = name === 'kind' && onlineOnly;
    }
  }
  const anyActive = searchFilters.source !== 'all' || searchFilters.field !== 'all' || searchFilters.kind !== 'all';
  filterToggle.classList.toggle('active', !searchFiltersEl.hidden || anyActive);
}

function searchQueryString(q) {
  const params = new URLSearchParams({ q });
  if (searchFilters.source !== 'all') params.set('source', searchFilters.source);
  if (searchFilters.field !== 'all') params.set('field', searchFilters.field);
  if (searchFilters.kind !== 'all' && searchFilters.source !== 'online' && searchFilters.source !== 'karafun') params.set('kind', searchFilters.kind);
  return params.toString();
}

async function search() {
  if (requestsAreClosed()) {
    setPage('search');
    return;
  }
  const q = searchInput.value.trim();
  if (!q) {
    renderEmpty(resultsEl, 'Enter a search term.');
    return;
  }
  const request = ++searchRequest;
  setMessage('Searching...');
  const response = await fetch(`/api/search?${searchQueryString(q)}`);
  if (request !== searchRequest) return;
  if (await applyRequestClosedResponse(response)) return;
  if (!response.ok) throw new Error(await response.text());
  const tracks = dedupeTracks(await response.json()).sort(compareTracks);
  resultsEl.replaceChildren();
  if (tracks.length === 0) {
    const unavailable = !publicSettings.localEnabled && !publicSettings.externalEnabled && !publicSettings.karafunEnabled
      ? 'Song requests are currently disabled.'
      : 'No songs found.';
    renderEmpty(resultsEl, unavailable);
    setMessage('');
    return;
  }

  const groups = groupTracks(tracks);
  for (const group of groups) {
    group.sort(compareTracks);
    resultsEl.append(renderResultGroup(group));
  }
  setMessage(`${tracks.length} result${tracks.length === 1 ? '' : 's'} in ${groups.length} song group${groups.length === 1 ? '' : 's'}`);
}

function updateClearSearchVisibility() {
  clearSearchButton.hidden = searchInput.value.trim().length === 0;
}

function renderTrackGroups(target, tracks, emptyText) {
  target.replaceChildren();
  const deduped = dedupeTracks(tracks).sort(compareTracks);
  if (deduped.length === 0) {
    renderEmpty(target, emptyText);
    return { tracks: 0, groups: 0 };
  }
  const groups = groupTracks(deduped);
  for (const group of groups) {
    group.sort(compareTracks);
    target.append(renderResultGroup(group));
  }
  return { tracks: deduped.length, groups: groups.length };
}

async function loadArtists(prefix = currentArtistPrefix) {
  if (requestsAreClosed()) {
    setPage('search');
    return;
  }
  const request = ++browseRequest;
  const filter = searchInput.value.trim();
  artistInitials.hidden = Boolean(filter);
  artistSongsHeader.hidden = true;
  artistSongs.hidden = true;
  artistSongs.replaceChildren();
  artistList.hidden = false;
  if (filter) {
    renderEmpty(artistList, 'Searching artists…');
    const response = await fetch(`/api/browse/songs?field=artist&q=${encodeURIComponent(filter)}`);
    if (request !== browseRequest) return;
    if (await applyRequestClosedResponse(response)) return;
    if (!response.ok) throw new Error(await response.text());
    renderTrackGroups(artistList, await response.json(), `No artists match "${filter}".`);
    return;
  }
  const letters = await loadBrowseLetters('artists').catch(() => null);
  if (request !== browseRequest) return;
  currentArtistPrefix = pickInitial(letters, prefix);
  prefix = currentArtistPrefix;
  renderInitialSelector(artistInitials, currentArtistPrefix, (next) => loadArtists(next).catch((err) => setMessage(err.message, true)), letters);
  renderEmpty(artistList, 'Loading artists…');
  const response = await fetch(`/api/browse/artists?prefix=${encodeURIComponent(prefix)}`);
  if (request !== browseRequest) return;
  if (await applyRequestClosedResponse(response)) return;
  if (!response.ok) throw new Error(await response.text());
  const artists = await response.json();
  artistList.replaceChildren();
  if (artists.length === 0) {
    renderEmpty(artistList, 'No artists found.');
    return;
  }
  for (const artist of artists) {
    const row = document.createElement('article');
    row.className = 'result-card artist-card';
    const top = document.createElement('div');
    top.className = 'result-main';
    const info = document.createElement('div');
    info.className = 'result-info';
    const title = document.createElement('h3');
    title.textContent = artist.artist || 'Unknown Artist';
    const meta = document.createElement('p');
    const songCount = Number(artist.songCount || 0);
    meta.textContent = `${songCount} song${songCount === 1 ? '' : 's'}`;
    info.append(title, meta);
    const button = document.createElement('button');
    button.className = 'icon-action-button';
    button.type = 'button';
    button.textContent = '›';
    button.title = `View songs by ${artist.artist || 'Unknown Artist'}`;
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', () => {
      artistListScrollY = window.scrollY || document.documentElement.scrollTop || 0;
      loadArtistSongs(artist.artist || 'Unknown Artist').catch((err) => setMessage(err.message, true));
    });
    top.append(info, button);
    row.addEventListener('click', (event) => {
      if (event.target !== button) button.click();
    });
    row.append(top);
    artistList.append(row);
  }
}

async function loadArtistSongs(artist) {
  if (requestsAreClosed()) {
    setPage('search');
    return;
  }
  artistList.hidden = true;
  artistSongsHeader.hidden = false;
  artistSongs.hidden = false;
  artistSongsTitle.textContent = artist;
  renderEmpty(artistSongs, 'Loading songs…');
  const response = await fetch(`/api/browse/artist-songs?artist=${encodeURIComponent(artist)}`);
  if (await applyRequestClosedResponse(response)) return;
  if (!response.ok) throw new Error(await response.text());
  const tracks = await response.json();
  const stats = renderTrackGroups(artistSongs, tracks, 'No songs found for this artist.');
  setMessage(`${stats.tracks} version${stats.tracks === 1 ? '' : 's'} in ${stats.groups} song${stats.groups === 1 ? '' : 's'}`);
}

async function loadSongs(prefix = currentSongPrefix) {
  if (requestsAreClosed()) {
    setPage('search');
    return;
  }
  const request = ++browseRequest;
  const filter = searchInput.value.trim();
  songInitials.hidden = Boolean(filter);
  if (filter) {
    renderEmpty(songResults, 'Searching songs…');
    const response = await fetch(`/api/browse/songs?field=title&q=${encodeURIComponent(filter)}`);
    if (request !== browseRequest) return;
    if (await applyRequestClosedResponse(response)) return;
    if (!response.ok) throw new Error(await response.text());
    renderTrackGroups(songResults, await response.json(), `No song titles match "${filter}".`);
    return;
  }
  const letters = await loadBrowseLetters('songs').catch(() => null);
  if (request !== browseRequest) return;
  currentSongPrefix = pickInitial(letters, prefix);
  prefix = currentSongPrefix;
  renderInitialSelector(songInitials, currentSongPrefix, (next) => loadSongs(next).catch((err) => setMessage(err.message, true)), letters);
  renderEmpty(songResults, 'Loading songs…');
  const response = await fetch(`/api/browse/songs?prefix=${encodeURIComponent(prefix)}`);
  if (request !== browseRequest) return;
  if (await applyRequestClosedResponse(response)) return;
  if (!response.ok) throw new Error(await response.text());
  const tracks = await response.json();
  const stats = renderTrackGroups(songResults, tracks, 'No songs found.');
  setMessage(`${stats.tracks} version${stats.tracks === 1 ? '' : 's'} in ${stats.groups} song${stats.groups === 1 ? '' : 's'}`);
}

function renderResultGroup(group) {
  const first = group[0];
  const row = document.createElement('article');
  row.className = 'result-card';

  const top = document.createElement('div');
  top.className = 'result-main';

  const info = document.createElement('div');
  info.className = 'result-info';
  const title = document.createElement('h3');
  title.textContent = first.title || 'Untitled';
  const artist = document.createElement('p');
  artist.textContent = first.artist || 'Unknown Artist';
  const meta = document.createElement('div');
  meta.className = 'meta-tags';
  const hasExternal = group.some(isExternalTrack);
  const hasKarafun = group.some(isKarafunTrack);
  if (hasKarafun) {
    const karafunTag = document.createElement('span');
    karafunTag.className = 'meta-tag karafun';
    karafunTag.title = 'KaraFun';
    karafunTag.append(karafunLogo(12));
    meta.append(karafunTag);
  }
  if (group.length > 1 || (hasExternal && !hasKarafun)) {
    const sourceTag = document.createElement('span');
    sourceTag.className = `meta-tag ${hasExternal ? 'brand' : ''}`;
    const otherOnline = group.some((track) => isExternalTrack(track) && !isKarafunTrack(track));
    if (group.length > 1) {
      if (otherOnline) sourceTag.append(karaokeNerdsIcon(12), ' ');
      sourceTag.append(`${group.length} versions`);
    } else {
      appendSourceLabel(sourceTag, first);
    }
    meta.append(sourceTag);
  }
  if (group.length === 1 && versionLabel(first)) {
    const discTag = document.createElement('span');
    discTag.className = 'meta-tag';
    discTag.textContent = versionLabel(first);
    meta.append(discTag);
  }
  info.append(title, artist, meta);

  const button = document.createElement('button');
  button.className = 'icon-action-button result-add-button';
  button.type = 'button';
  button.textContent = '+';
  button.title = group.length > 1 ? 'Choose a version to add' : 'Add or see options';
  button.setAttribute('aria-label', `${group.length > 1 ? 'Choose a version of' : 'Add'} ${title.textContent}`);
  button.addEventListener('click', () => {
    if (group.length > 1) {
      openVersionDialog(group);
    } else {
      openOptionsDialog(first);
    }
  });

  top.append(info, button);
  row.append(top);
  return row;
}

function renderTrackOptions(track) {
  const key = trackKey(track);
  const options = document.createElement('div');
  options.className = 'result-options expanded';

  if (!isExternalTrack(track)) {
    const keyControls = document.createElement('div');
    keyControls.className = 'key-controls';
    const keyLabel = document.createElement('span');
    keyLabel.textContent = `Key: ${formatKeyAdjustment(keyAdjustments.get(key) || 0)}`;
    const down = document.createElement('button');
    down.className = 'secondary compact';
    down.textContent = '−';
    down.addEventListener('click', () => {
      const next = Math.max(-6, (keyAdjustments.get(key) || 0) - 1);
      keyAdjustments.set(key, next);
      keyLabel.textContent = `Key: ${formatKeyAdjustment(next)}`;
    });
    const up = document.createElement('button');
    up.className = 'secondary compact';
    up.textContent = '+';
    up.addEventListener('click', () => {
      const next = Math.min(6, (keyAdjustments.get(key) || 0) + 1);
      keyAdjustments.set(key, next);
      keyLabel.textContent = `Key: ${formatKeyAdjustment(next)}`;
    });
    keyControls.append(keyLabel, down, up);
    options.append(keyControls);
  }

  const actions = document.createElement('div');
  actions.className = 'option-actions';

  const add = document.createElement('button');
  add.className = `icon-action-button option-icon-button ${recentlyAdded.has(key) ? 'success' : 'primary'}`;
  add.textContent = recentlyAdded.has(key) ? '✓' : '+';
  add.title = recentlyAdded.has(key) ? 'Added' : 'Add to queue';
  add.setAttribute('aria-label', recentlyAdded.has(key) ? 'Added' : 'Add to queue');
  add.disabled = recentlyAdded.has(key);
  add.addEventListener('click', () => requestTrack(track, add));

  const lyrics = document.createElement('button');
  lyrics.className = 'icon-action-button option-icon-button secondary';
  lyrics.textContent = '♪';
  lyrics.title = 'View lyrics';
  lyrics.setAttribute('aria-label', 'View lyrics');
  lyrics.addEventListener('click', () => openLyrics(track));

  actions.append(add, lyrics);
  options.append(actions);
  return options;
}

function openOptionsDialog(track) {
  optionsDialogTitle.textContent = `${track.title || 'Untitled'} Options`;
  optionsDialogBody.replaceChildren();
  const meta = document.createElement('p');
  meta.className = 'muted';
  meta.append(`${track.artist || 'Unknown Artist'}`);
  if (isExternalTrack(track)) {
    meta.append(' · ');
    appendSourceLabel(meta, track);
  }
  if (versionLabel(track)) meta.append(` · ${versionLabel(track)}`);
  optionsDialogBody.append(meta, renderTrackOptions(track));
  optionsDialog.showModal();
}

function formatKeyAdjustment(value) {
  return value > 0 ? `+${value}` : String(value);
}

function openVersionDialog(group) {
  activeVersionLyricsTrack = group[0] || null;
  versionDialogTitle.textContent = trackLabel(group[0]);
  versionList.replaceChildren();
  for (const track of group) {
    const row = document.createElement('article');
    row.className = 'version-row';

    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = displayVersionLabel(track);
    const meta = document.createElement('span');
    appendSourceMeta(meta, track, [
      versionLabel(track) && versionLabel(track) !== title.textContent ? versionLabel(track) : '',
    ]);
    info.append(title, meta);

    const optionsButton = document.createElement('button');
    optionsButton.className = 'icon-action-button result-add-button';
    optionsButton.type = 'button';
    optionsButton.textContent = '+';
    optionsButton.title = 'Add or see options';
    optionsButton.setAttribute('aria-label', `Add ${versionLabel(track) || title.textContent}`);
    optionsButton.addEventListener('click', () => openOptionsDialog(track));

    row.append(info, optionsButton);
    versionList.append(row);
  }
  versionDialog.showModal();
}

function requestBodyForTrack(track, requestedBy) {
  const body = {
    trackId: track.id,
    requestedBy,
    singerUuid: getSingerUuid(),
    keyAdjustment: isExternalTrack(track) ? 0 : keyAdjustments.get(trackKey(track)) || 0,
  };
  if (isExternalTrack(track)) {
    body.external = {
      title: track.title,
      artist: track.artist,
      url: track.externalUrl,
      brand: track.brand || track.discId,
      source: track.source || 'karaoke-nerds',
    };
  }
  return body;
}

async function requestTrack(track, button) {
  const requestedBy = requireSingerName();
  if (!requestedBy) return;

  button.disabled = true;
  button.textContent = '…';
  const response = await fetch('/api/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBodyForTrack(track, requestedBy)),
  });

  if (await applyRequestClosedResponse(response)) {
    button.disabled = false;
    button.textContent = '+';
    return;
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    button.disabled = false;
    button.textContent = '+';
    setMessage(error.error || 'Request failed', true);
    return;
  }

  const created = await response.json().catch(() => null);
  if (created?.id) watchRequest(created.id, trackLabel(track));

  const key = trackKey(track);
  recentlyAdded.add(key);
  button.textContent = '✓';
  button.className = 'icon-action-button option-icon-button success';
  const toastText = `Added "${trackLabel(track)}" to ${requestedBy}'s queue.`;
  setMessage(toastText);
  closeRequestPopups();
  showToast(toastText);
  setTimeout(() => recentlyAdded.delete(key), 3000);
  await refreshQueue();
}

// Station picks requests up a few seconds after they are sent and can still turn them down (for
// example when the singer name belongs to another singer there), so follow each one until Station
// has answered and tell the singer if it was not queued.
const REQUEST_WATCH_INTERVAL_MS = 4000;
const REQUEST_WATCH_LIMIT_MS = 3 * 60 * 1000;

function watchRequest(requestId, label) {
  const started = Date.now();
  const check = async () => {
    try {
      const response = await fetch(`/api/requests/${encodeURIComponent(requestId)}`);
      if (response.ok) {
        const request = await response.json();
        if (request.status === 'rejected') {
          const text = `"${label}" was not added: ${request.error || 'the host could not queue it'}.`;
          setMessage(text, true);
          showToast(text);
          await refreshQueue();
          return;
        }
        if (request.status === 'queued') return;
      }
    } catch {
      // Network hiccup; try again on the next tick.
    }
    if (Date.now() - started < REQUEST_WATCH_LIMIT_MS) setTimeout(check, REQUEST_WATCH_INTERVAL_MS);
  };
  setTimeout(check, REQUEST_WATCH_INTERVAL_MS);
}

async function openLyrics(track) {
  lyricsDialogTitle.textContent = `${track.title || 'Untitled'} Lyrics`;
  lyricsContent.textContent = 'Loading…';
  lyricsDialog.showModal();
  try {
    const response = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(track.artist || '')}/${encodeURIComponent(track.title || '')}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Lyrics not found');
    const data = await response.json();
    lyricsContent.textContent = data.lyrics || 'No lyrics available';
  } catch {
    lyricsContent.textContent = 'Lyrics not found';
  }
}

async function refreshQueue() {
  const name = singerName();
  const uuid = getSingerUuid();
  if (!name && !uuid) {
    renderEmpty(queueEl, 'Enter your name to see your queue.');
    updateQueueFooter();
    return;
  }
  const params = new URLSearchParams({ singerUuid: uuid });
  if (name) params.set('name', name);
  const response = await fetch(`/api/my-queue?${params.toString()}`);
  if (!response.ok) throw new Error(await response.text());
  lastQueueItems = await response.json();
  renderQueue();
  updateQueueFooter();
}

function updateQueueFooter() {
  const nextSong = lastQueueItems.find((item) => item.status === 'playing') || lastQueueItems.find((item) => item.status === 'queued');
  const activeCount = lastQueueItems.filter((item) => item.status === 'playing' || item.status === 'queued').length;
  queueFooterLabel.hidden = !nextSong;
  queueFooterLabel.textContent = nextSong?.status === 'playing' ? 'Now singing' : 'Up next';
  queueFooterSummary.textContent = nextSong ? trackLabel(nextSong) : 'Your queue is empty';
  queueFooterSummary.classList.toggle('is-empty', !nextSong);
  queueFooterBadge.hidden = activeCount === 0;
  queueFooterBadge.textContent = String(activeCount);
  queueFooter.setAttribute('aria-label', `My queue, ${activeCount} active ${activeCount === 1 ? 'song' : 'songs'}`);
}

function renderQueue() {
  queueEl.replaceChildren();
  if (lastQueueItems.length === 0) {
    renderEmpty(queueEl, 'No queued songs yet. New requests appear here after Station syncs.');
    return;
  }
  lastQueueItems.forEach((item, index) => {
    const row = document.createElement('article');
    row.className = 'queue-item';
    row.dataset.queueId = String(item.id);
    row.draggable = item.status === 'queued';
    if (row.draggable) {
      row.title = 'Drag to reorder';
      row.addEventListener('dragstart', (event) => {
        draggedQueueId = item.id;
        row.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(item.id));
      });
      row.addEventListener('dragend', () => {
        draggedQueueId = null;
        row.classList.remove('dragging');
      });
      row.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (draggedQueueId && draggedQueueId !== item.id && item.status === 'queued') {
          row.classList.add('drop-target');
        }
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
      row.addEventListener('drop', (event) => {
        event.preventDefault();
        row.classList.remove('drop-target');
        const sourceId = draggedQueueId || event.dataTransfer.getData('text/plain');
        if (sourceId && sourceId !== item.id) {
          reorderQueueByDrag(String(sourceId), String(item.id));
        }
      });
    }

    const info = document.createElement('div');
    info.className = 'queue-info';
    const dragHandle = document.createElement('span');
    dragHandle.className = 'drag-handle';
    dragHandle.textContent = item.status === 'queued' ? '☰' : '';
    const title = document.createElement('strong');
    title.textContent = trackLabel(item);
    const meta = document.createElement('span');
    meta.textContent = `${item.status} · position ${item.position}`;
    info.append(dragHandle, title, meta);

    const controls = document.createElement('div');
    controls.className = 'queue-controls';

    const remove = document.createElement('button');
    remove.className = 'danger';
    remove.textContent = 'Remove';
    remove.disabled = item.status !== 'queued';
    remove.addEventListener('click', () => removeQueueItem(item.id));

    controls.append(remove);
    row.append(info, controls);
    queueEl.append(row);
  });
}

async function reorderQueueByDrag(sourceId, targetId) {
  const queued = lastQueueItems.filter((item) => item.status === 'queued');
  const fromIndex = queued.findIndex((item) => String(item.id) === String(sourceId));
  const toIndex = queued.findIndex((item) => String(item.id) === String(targetId));
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

  const reorderedQueued = [...queued];
  reorderedQueued.splice(toIndex, 0, reorderedQueued.splice(fromIndex, 1)[0]);
  const queueIds = reorderedQueued.map((item) => item.id);
  const nextQueued = [...reorderedQueued];
  lastQueueItems = lastQueueItems.map((item) => item.status === 'queued' ? nextQueued.shift() : item);
  renderQueue();
  updateQueueFooter();
  await sendQueueReorder(queueIds);
}

async function sendQueueReorder(queueIds) {
  await fetch('/api/my-queue/reorder', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: singerName(),
      singerUuid: getSingerUuid(),
      queueIds,
    }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.json()).error || 'Reorder failed');
    setMessage('Queue order update sent to Station.');
  }).catch((err) => {
    setMessage(err.message, true);
    refreshQueue().catch(() => {});
  });
}

async function removeQueueItem(queueId) {
  const params = new URLSearchParams({ singerUuid: getSingerUuid() });
  if (singerName()) params.set('name', singerName());
  const response = await fetch(`/api/my-queue/${encodeURIComponent(queueId)}?${params.toString()}`, { method: 'DELETE' });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Remove failed' }));
    setMessage(error.error || 'Remove failed', true);
    return;
  }
  setMessage('Remove request sent to Station.');
  await refreshQueue();
}

async function openHistory() {
  const name = requireSingerName();
  if (!name) return;
  historyList.replaceChildren();
  renderEmpty(historyList, 'Loading history…');
  historyDialog.showModal();
  await refreshHistory();
}

async function refreshHistory() {
  const params = new URLSearchParams({ name: singerName(), singerUuid: getSingerUuid() });
  const response = await fetch(`/api/history/self?${params.toString()}`);
  if (!response.ok) {
    renderEmpty(historyList, 'Could not load history.');
    return;
  }
  const data = await response.json();
  const songs = Array.isArray(data.songs) ? data.songs.filter(isCompletedHistorySong) : [];
  renderHistory(songs);
}

function renderHistory(songs) {
  historyList.replaceChildren();
  if (songs.length === 0) {
    renderEmpty(historyList, 'No completed songs in history yet.');
    return;
  }
  for (const song of songs) {
    const row = document.createElement('article');
    row.className = 'version-row';

    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = [song.artist, song.title].filter(Boolean).join(' - ') || song.title || 'Untitled';
    const meta = document.createElement('span');
    const completedAt = song.completedAt || song.requestedAt;
    meta.textContent = [
      song.status || 'completed',
      song.status === 'rejected' && song.error ? song.error : '',
      completedAt ? new Date(completedAt).toLocaleString() : '',
    ].filter(Boolean).join(' · ');
    info.append(title, meta);

    const recall = document.createElement('button');
    recall.className = 'action-menu-button';
    recall.textContent = 'Recall';
    recall.disabled = !canRecallHistorySong(song);
    recall.title = recall.disabled ? 'This history item cannot be recalled because it is missing track details.' : 'Add this song to your queue again';
    recall.addEventListener('click', () => recallHistorySong(song, recall));

    row.append(info, recall);
    historyList.append(row);
  }
}

async function recallHistorySong(song, button) {
  const requestedBy = requireSingerName();
  if (!requestedBy || !canRecallHistorySong(song)) return;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = 'Adding…';
  try {
    const isExternal = Boolean(song.track?.url);
    // KaraFun songs keep their karafun:<id> as the track id; other online songs are keyed by URL.
    const trackId = isKarafunUrl(song.track.url)
      ? song.track.url
      : isExternal ? await externalTrackIdForUrl(song.track.url) : song.track.trackId;
    const body = {
      trackId,
      requestedBy,
      singerUuid: getSingerUuid(),
      keyAdjustment: isExternal ? 0 : Number(song.keyAdjustment || 0),
    };
    if (isExternal) {
      body.external = {
        title: song.title,
        artist: song.artist,
        url: song.track.url,
        source: song.track.source || 'karaoke-nerds',
      };
    }
    const response = await fetch('/api/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (await applyRequestClosedResponse(response)) return;
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Could not recall song' }));
      throw new Error(error.error || 'Could not recall song');
    }
    const created = await response.json().catch(() => null);
    if (created?.id) watchRequest(created.id, [song.artist, song.title].filter(Boolean).join(' - ') || song.title);
    button.textContent = 'Added';
    setMessage(`Recalled "${[song.artist, song.title].filter(Boolean).join(' - ') || song.title}" to ${requestedBy}'s queue.`);
    await refreshQueue();
  } catch (error) {
    button.disabled = false;
    button.textContent = originalText;
    setMessage(error.message || 'Could not recall song', true);
  }
}

async function exportHistory() {
  const name = requireSingerName();
  if (!name) return;
  const params = new URLSearchParams({ name, singerUuid: getSingerUuid() });
  const response = await fetch(`/api/history/self/export?${params.toString()}`);
  if (!response.ok) {
    manageHistoryStatus.textContent = 'Could not export singer history.';
    return;
  }
  downloadJsonFile(safeHistoryFilename(name), await response.json());
  setMessage('Singer history exported.');
  manageHistoryStatus.textContent = 'Singer history exported.';
}

function readJsonFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(JSON.parse(String(reader.result || '')));
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsText(file);
  });
}

async function importHistory(file) {
  const name = requireSingerName();
  if (!name || !file) return;
  try {
    manageHistoryStatus.textContent = 'Importing history…';
    const data = await readJsonFile(file);
    const response = await fetch('/api/history/self/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, singerUuid: getSingerUuid(), data }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Could not import singer history.');
    }
    const result = await response.json();
    await loadSingerProfile().catch(() => {});
    setMessage(`Imported ${Number(result.imported || 0)} history song${Number(result.imported || 0) === 1 ? '' : 's'}.`);
    manageHistoryStatus.textContent = `Imported ${Number(result.imported || 0)} history songs and updated the profile.`;
  } catch (error) {
    manageHistoryStatus.textContent = error.message || 'Could not import singer history.';
    setMessage(manageHistoryStatus.textContent, true);
  } finally {
    historyImportInput.value = '';
  }
}

searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    clearTimeout(searchTimer);
    searchInput.blur();
    runActiveQuery();
  }
});
searchInput.addEventListener('input', () => {
  updateClearSearchVisibility();
  clearTimeout(searchTimer);
  if (!searchInput.value.trim() && getActivePage() === 'search') {
    searchRequest++;
    renderEmpty(resultsEl, 'Search for a song to get started.');
    setMessage('');
    return;
  }
  // An empty filter on Artists / Songs goes straight back to the letter list.
  searchTimer = setTimeout(runActiveQuery, searchInput.value.trim() ? 350 : 0);
});
filterToggle.addEventListener('click', () => {
  searchFiltersEl.hidden = !searchFiltersEl.hidden;
  filterToggle.setAttribute('aria-expanded', String(!searchFiltersEl.hidden));
  renderSearchFilters();
});
searchFiltersEl.addEventListener('click', (event) => {
  const chip = event.target.closest('.filter-chip');
  const group = chip?.closest('[data-filter]');
  if (!chip || !group || chip.disabled) return;
  searchFilters[group.dataset.filter] = chip.dataset.value;
  renderSearchFilters();
  if (getActivePage() === 'search' && searchInput.value.trim()) {
    search().catch((err) => setMessage(err.message, true));
  }
});

clearSearchButton.addEventListener('click', () => {
  clearTimeout(searchTimer);
  searchRequest++;
  searchInput.value = '';
  updateClearSearchVisibility();
  renderEmpty(resultsEl, 'Search for a song to get started.');
  setMessage('');
  if (getActivePage() !== 'search') runActiveQuery();
  searchInput.focus();
});
pageTabs.forEach((tab) => {
  tab.addEventListener('click', () => setPage(tab.dataset.page || 'search'));
});
backToArtistsButton.addEventListener('click', () => {
  artistSongsHeader.hidden = true;
  artistSongs.hidden = true;
  artistList.hidden = false;
  setMessage('');
  requestAnimationFrame(() => {
    window.scrollTo({ top: artistListScrollY, behavior: 'auto' });
  });
});
profileButton.addEventListener('click', (event) => {
  event.stopPropagation();
  setProfileMenu(profileMenu.hidden);
});
editNameButton.addEventListener('click', () => {
  setProfileMenu(false);
  openNameDialog();
});
profileImageButton.addEventListener('click', () => {
  setProfileMenu(false);
  openProfileEditor().catch((error) => showToast(error.message));
});
closeProfileImageDialog.addEventListener('click', () => {
  if (!profileEditorSaving) profileImageDialog.close();
});
profileImageDialog.addEventListener('cancel', (event) => {
  if (profileEditorSaving) event.preventDefault();
});
profileImageDialog.addEventListener('close', () => {
  if (!profileImageDialog.open) discardProfileDraft();
});
uploadProfileImageButton.addEventListener('click', () => profileImageInput.click());
profileImageInput.addEventListener('change', () => {
  selectProfileImage(profileImageInput.files?.[0]).catch((error) => showToast(error.message));
});
removeProfileImageButton.addEventListener('click', () => {
  if (profileEditorLoading || profileEditorSaving) return;
  discardProfileDraft();
  profileDraft = { remove: true };
  profileImageStatus.textContent = 'Save Crop to remove your picture, or Cancel to keep it.';
  updateProfileEditorControls();
});
saveProfileCropButton.addEventListener('click', saveProfileCrop);
window.addEventListener('resize', resizeProfileEditor);
window.visualViewport?.addEventListener('resize', resizeProfileEditor);
logoutButton.addEventListener('click', () => {
  setProfileMenu(false);
  logoutProfile();
});
for (const button of themeChoiceButtons) {
  button.addEventListener('click', () => {
    window.KaraokeTheme.setChoice(button.dataset.themeChoice);
    renderThemePicker();
  });
}
document.addEventListener('click', (event) => {
  if (!profileMenu.hidden && !profileMenu.contains(event.target) && !profileButton.contains(event.target)) {
    setProfileMenu(false);
  }
});
function setProfileMenu(open) {
  profileMenu.hidden = !open;
  profileButton.setAttribute('aria-expanded', String(open));
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !profileMenu.hidden) {
    setProfileMenu(false);
    profileButton.focus();
  }
});
manageHistoryButton.addEventListener('click', () => {
  setProfileMenu(false);
  if (!requireSingerName()) return;
  manageHistoryStatus.textContent = '';
  manageHistoryDialog.showModal();
});
closeManageHistoryDialog.addEventListener('click', () => manageHistoryDialog.close());
queueFooter.addEventListener('click', () => {
  renderQueue();
  queueDialog.showModal();
});
openHistoryDialogButton.addEventListener('click', () => {
  openHistory().catch((err) => setMessage(err.message, true));
});
closeQueueDialog.addEventListener('click', () => queueDialog.close());
closeHistoryDialog.addEventListener('click', () => historyDialog.close());
closeVersionDialog.addEventListener('click', () => versionDialog.close());
versionLyricsButton.addEventListener('click', () => {
  if (!activeVersionLyricsTrack) return;
  versionDialog.close();
  openLyrics(activeVersionLyricsTrack).catch((err) => setMessage(err.message, true));
});
closeLyricsDialog.addEventListener('click', () => lyricsDialog.close());
closeOptionsDialog.addEventListener('click', () => optionsDialog.close());
nameDialogSave.addEventListener('click', () => {
  if (saveSingerName(nameDialogInput.value)) nameDialog.close();
});
nameDialogInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && saveSingerName(nameDialogInput.value)) nameDialog.close();
});
nameDialogInput.addEventListener('input', () => {
  nameDialogError.textContent = '';
});
nameDialog.addEventListener('cancel', (event) => {
  if (!requestsAreClosed() && !validateSingerName(singerName()).valid) event.preventDefault();
});
nameDialog.addEventListener('close', () => {
  if (!requestsAreClosed() && !validateSingerName(singerName()).valid) {
    setTimeout(() => openNameDialog(), 0);
  }
});
exportHistoryButton.addEventListener('click', () => {
  exportHistory().catch((error) => { manageHistoryStatus.textContent = error.message; });
});
importHistoryButton.addEventListener('click', () => {
  historyImportInput.click();
});
historyImportInput.addEventListener('change', () => importHistory(historyImportInput.files?.[0]));

singerNameInput.value = localStorage.getItem(singerNameKey) || '';
renderThemePicker();
updateProfileButton();
await loadSingerProfile().catch(() => {});
updateClearSearchVisibility();
renderEmpty(resultsEl, 'Search for a song to get started.');
updateRequestPageVisibility();
await loadPublicConfig();
renderInitialSelector(artistInitials, currentArtistPrefix, (next) => loadArtists(next).catch((err) => setMessage(err.message, true)));
renderInitialSelector(songInitials, currentSongPrefix, (next) => loadSongs(next).catch((err) => setMessage(err.message, true)));
if (!requestsAreClosed()) {
  await refreshQueue().catch(() => renderEmpty(queueEl, 'Queue is not available yet.'));
}
if (!requestsAreClosed() && !validateSingerName(singerName()).valid) openNameDialog();
setInterval(() => {
  loadPublicConfig()
    .then(() => {
      if (!requestsAreClosed()) refreshQueue().catch(() => {});
    })
    .catch(() => {});
}, 5000);
