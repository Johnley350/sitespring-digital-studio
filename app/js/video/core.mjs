// Cinematic Studio: the timing, templates and checks for promotional videos (15, 30 or 60 seconds), shared by every project.
// Pure logic: no DOM and no canvas, so the same rules run in the browser and in the Node tests.
// Times are in seconds. The browser draws and records the video; this file decides what is on screen at each moment.
import { clampNumber, hexOr, slugify, text as cleanText } from '../tools/core/shared.mjs';

export const DURATIONS = [15, 30, 60];
export const FPS = 30;

export const FORMATS = {
  vertical: { label: 'Vertical 9:16 (stories, reels, short video)', width: 1080, height: 1920 },
  square: { label: 'Square 1:1 (feed posts)', width: 1080, height: 1080 },
  landscape: { label: 'Landscape 16:9 (website and video platforms)', width: 1920, height: 1080 },
};

export const TRANSITIONS = {
  cut: { label: 'Cut', seconds: 0 },
  fade: { label: 'Fade', seconds: 0.7 },
  slide: { label: 'Slide', seconds: 0.6 },
  zoom: { label: 'Zoom', seconds: 0.7 },
  wipe: { label: 'Wipe', seconds: 0.7 },
};

export const MOTIONS = { still: 'Still', zoomIn: 'Slow zoom in', zoomOut: 'Slow zoom out', panLeft: 'Pan left', panRight: 'Pan right' };
export const STYLES = { sans: 'Modern sans-serif', serif: 'Elegant serif' };
export const MUSIC_MODES = {
  ambient: 'Built-in soft ambient (made in your browser, no licence needed)',
  upload: 'My uploaded track',
  off: 'No music',
};
export const VOICE_MODES = {
  none: 'No voice-over',
  upload: 'My narration (a file from my library, or one I record)',
};

// The groups in the template picker. Every template belongs to one of them.
export const TEMPLATE_CATEGORIES = {
  hospitality: 'Hotels, rentals, resorts and villas',
  realEstate: 'Real estate',
  restaurant: 'Restaurants and cafés',
  fashion: 'Fashion',
  beauty: 'Beauty',
  product: 'Products',
  ecommerce: 'Online shops',
  automotive: 'Cars and automotive',
  events: 'Events',
  personal: 'Personal brands',
  general: 'Business',
};

export const LIMITS = {
  scenes: 8, title: 60, subtitle: 90, brand: 40, cta: 30, hint: 80,
  minSceneSeconds: 2, minWeight: 0.5, maxWeight: 3, defaultVolume: 0.6,
  voiceMaxSeconds: 120, duckLevel: 0.35,
};

export const END_CARD_FADE = 0.7;
const DEFAULT_CTA = 'Book your stay';
const DEFAULT_ACCENT = '#b08d57';

// Starting points for each category. Each scene says which kind of photo or clip it needs (hint). Text uses {name}, which becomes the
// brand name when the template is applied. Every template is a complete film: the owner replaces the photos and, where needed, the words.
export const TEMPLATES = {
  'luxury-hotel': {
    category: 'hospitality',
    label: 'Luxury hotel showcase',
    summary: 'A refined walk through the entrance, rooms, grounds and dining. Calm pacing for premium hotels.',
    formats: ['landscape', 'vertical', 'square'], defaultFormat: 'landscape',
    durations: [30, 60, 15], defaultDuration: 30,
    style: 'serif', accent: '#b08d57', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Entrance or exterior', title: 'Welcome to {name}', subtitle: 'Where every stay feels like a celebration', weight: 1.4, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Suite or bedroom', title: 'Rooms made for rest', subtitle: 'Generous space, soft light, considered detail', weight: 1.2, motion: 'panLeft', transition: 'slide' },
      { hint: 'Pool, spa or grounds', title: 'Unwind outdoors', subtitle: 'Pool, gardens and quiet corners', weight: 1.2, motion: 'panRight', transition: 'fade' },
      { hint: 'Restaurant or bar', title: 'Dine beautifully', subtitle: 'Seasonal menus, served with care', weight: 1.0, motion: 'zoomOut', transition: 'zoom' },
    ],
  },
  'airbnb-teaser': {
    category: 'hospitality',
    label: 'Vacation rental teaser',
    summary: 'A short, friendly vertical video for a holiday rental listing. Bright, quick and easy to share.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15, 30], defaultDuration: 15,
    style: 'sans', accent: '#0f766e', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Exterior or entrance', title: 'Your next stay starts here', subtitle: 'A holiday rental, ready when you arrive', weight: 1.1, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Bedroom', title: 'Sleep well', subtitle: 'Comfortable beds and calm rooms', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Living room or kitchen', title: 'Cook, relax, repeat', subtitle: 'Everything you need, all in one place', weight: 1.0, motion: 'panRight', transition: 'slide' },
      { hint: 'View, balcony or garden', title: 'Make it yours', subtitle: 'Book your stay', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'resort-getaway': {
    category: 'hospitality',
    label: 'Resort getaway',
    summary: 'Sun, water and unhurried motion for resorts. Warm, relaxed rhythm.',
    formats: ['landscape', 'vertical', 'square'], defaultFormat: 'landscape',
    durations: [15, 30, 60], defaultDuration: 30,
    style: 'sans', accent: '#0e7490', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Beach or pool', title: 'Escape to {name}', subtitle: 'Sun, water and nothing to plan', weight: 1.3, motion: 'panLeft', transition: 'fade' },
      { hint: 'Sunset or ocean view', title: 'Sunsets worth staying for', subtitle: 'Golden hour, every evening', weight: 1.2, motion: 'zoomIn', transition: 'wipe' },
      { hint: 'Spa or pool lounge', title: 'Recharge completely', subtitle: 'Spa, pools and slow mornings', weight: 1.1, motion: 'panRight', transition: 'slide' },
      { hint: 'Dining or activity', title: 'Stay as long as you like', subtitle: 'Dining, activities and room to breathe', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'private-villa': {
    category: 'hospitality',
    label: 'Private villa signature',
    summary: 'An elegant film for a private villa: architecture, living spaces and the view. Slow, editorial pacing.',
    formats: ['landscape', 'square'], defaultFormat: 'landscape',
    durations: [60, 30], defaultDuration: 60,
    style: 'serif', accent: '#8c6d3f', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Villa exterior or aerial', title: 'A private villa, made for you', subtitle: 'Architecture, light and space', weight: 1.4, motion: 'zoomOut', transition: 'fade' },
      { hint: 'Living room', title: 'Living spaces', subtitle: 'Gather, cook, linger', weight: 1.2, motion: 'panLeft', transition: 'slide' },
      { hint: 'Pool or garden', title: 'Your own outdoor world', subtitle: 'Private pool, gardens and shade', weight: 1.3, motion: 'panRight', transition: 'fade' },
      { hint: 'Bedroom with a view', title: 'Bedrooms with a view', subtitle: 'Wake up to the scenery', weight: 1.2, motion: 'zoomIn', transition: 'wipe' },
      { hint: 'Terrace at sunset', title: 'Your private escape', subtitle: 'Reserve the villa', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'hotel-offer': {
    category: 'hospitality',
    label: 'Hotel offer promotion',
    summary: 'A bold, clear promotion for a current hotel offer. Replace the placeholder text with your offer details.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15, 30], defaultDuration: 15,
    style: 'sans', accent: '#b91c1c', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Hotel exterior or room', title: 'Limited-time offer', subtitle: 'Replace with your offer details', weight: 1.2, motion: 'zoomIn', transition: 'cut' },
      { hint: 'Room or suite', title: 'Comfort you will notice', subtitle: 'Replace with what is included', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Pool, spa or restaurant', title: 'Plus the extras', subtitle: 'Replace with dates or conditions', weight: 1.0, motion: 'panRight', transition: 'fade' },
    ],
  },
  'rental-quick-ad': {
    category: 'hospitality',
    label: 'Vacation rental quick ad',
    summary: 'A 15-second social ad for a rental: one hook, one highlight and a call to book.',
    formats: ['square', 'vertical'], defaultFormat: 'square',
    durations: [15], defaultDuration: 15,
    style: 'sans', accent: '#1d4ed8', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Best photo of the property', title: 'Stay here', subtitle: 'Your holiday home, ready to book', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Favourite room or view', title: 'Space to relax', subtitle: 'Comfortable, bright and well equipped', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Outdoor space or area', title: 'Close to everything', subtitle: 'Explore on your own terms', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'property-showcase': {
    category: 'realEstate',
    label: 'Property showcase',
    summary: 'A bright, confident film for a home or apartment for sale or rent: the rooms, the light and the view.',
    formats: ['landscape', 'vertical', 'square'], defaultFormat: 'landscape',
    durations: [30, 60, 15], defaultDuration: 30,
    style: 'sans', accent: '#1e3a5f', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Front of the property', title: 'Welcome home', subtitle: 'Light, space and a place to belong', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Living room', title: 'Room to live', subtitle: 'Bright, open and ready for your life', weight: 1.1, motion: 'panLeft', transition: 'slide' },
      { hint: 'Kitchen', title: 'Cook with space', subtitle: 'Modern finishes and generous storage', weight: 1.0, motion: 'panRight', transition: 'slide' },
      { hint: 'Bedroom', title: 'Rooms that rest', subtitle: 'Quiet, comfortable and well placed', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
      { hint: 'Garden, balcony or view', title: 'Outside, your view', subtitle: 'Book a viewing with {name}', weight: 1.0, motion: 'zoomIn', transition: 'fade' },
    ],
  },
  'restaurant-story': {
    category: 'restaurant',
    label: 'Restaurant feature',
    summary: 'Appetite-led motion for a restaurant, café or bar: the food, the room and the people who make it.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15, 30], defaultDuration: 15,
    style: 'serif', accent: '#9a3412', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Hero dish', title: '{name}', subtitle: 'Cooked with care, served with pride', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Close-up of the food', title: 'Fresh every day', subtitle: 'Seasonal ingredients, made in our kitchen', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Dining room or bar', title: 'Come as you are', subtitle: 'Warm light and good company', weight: 1.0, motion: 'panRight', transition: 'fade' },
      { hint: 'Chef or team', title: 'Made by hands that care', subtitle: 'Meet the people behind the plate', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'fashion-lookbook': {
    category: 'fashion',
    label: 'Fashion lookbook',
    summary: 'Editorial pacing for a collection: the fabric, the silhouette and the finished look.',
    formats: ['vertical', 'landscape', 'square'], defaultFormat: 'vertical',
    durations: [15, 30, 60], defaultDuration: 30,
    style: 'serif', accent: '#262626', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Model in a full look', title: '{name}', subtitle: 'The new collection', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Close-up of the fabric', title: 'Texture', subtitle: 'Considered cloth, cut with care', weight: 1.0, motion: 'panLeft', transition: 'wipe' },
      { hint: 'Full length, outdoors', title: 'Made to move', subtitle: 'Silhouettes that follow you', weight: 1.1, motion: 'panRight', transition: 'slide' },
      { hint: 'Accessory or shoes', title: 'The finishing touch', subtitle: 'Shop the look at {name}', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'beauty-ritual': {
    category: 'beauty',
    label: 'Beauty ritual',
    summary: 'Soft, luminous motion for skincare, hair or makeup: the texture, the application and the result.',
    formats: ['vertical', 'square'], defaultFormat: 'vertical',
    durations: [15, 30], defaultDuration: 15,
    style: 'serif', accent: '#be185d', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Product on a soft surface', title: '{name}', subtitle: 'Care that feels like a ritual', weight: 1.1, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Texture close-up', title: 'Light, pure texture', subtitle: 'Absorbs quickly and leaves skin soft', weight: 1.0, motion: 'panLeft', transition: 'fade' },
      { hint: 'Application', title: 'A little goes far', subtitle: 'Simple steps, every day', weight: 1.0, motion: 'panRight', transition: 'slide' },
      { hint: 'The result', title: 'Glow, naturally', subtitle: 'Discover {name} today', weight: 1.1, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'product-spotlight': {
    category: 'product',
    label: 'Product spotlight',
    summary: 'A clean hero film for one product: its form, its details and a clear reason to buy.',
    formats: ['square', 'landscape', 'vertical'], defaultFormat: 'square',
    durations: [15, 30], defaultDuration: 15,
    style: 'sans', accent: '#0f172a', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Hero shot of the product', title: 'Introducing {name}', subtitle: 'Designed to be used every day', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Detail and materials', title: 'Made well', subtitle: 'Quality you can see and feel', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Product in use', title: 'Made for real life', subtitle: 'Simple to use, easy to love', weight: 1.0, motion: 'panRight', transition: 'fade' },
      { hint: 'Product with packaging', title: 'Ready to give or keep', subtitle: 'Order yours from {name}', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'online-shop-promo': {
    category: 'ecommerce',
    label: 'Online shop promotion',
    summary: 'A short, punchy ad for an online store: the range, a highlight and where to buy.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15], defaultDuration: 15,
    style: 'sans', accent: '#ea580c', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Best-selling product', title: 'New at {name}', subtitle: 'Shop the collection', weight: 1.1, motion: 'zoomIn', transition: 'cut' },
      { hint: 'Range of products', title: 'Something for everyone', subtitle: 'Find your favourites', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Product with its price or bundle', title: 'This week only', subtitle: 'Special prices, while stocks last', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'car-reveal': {
    category: 'automotive',
    label: 'Car reveal',
    summary: 'Dramatic, low-angle motion for a vehicle or a showroom: the car first, then the detail and the drive.',
    formats: ['landscape', 'vertical', 'square'], defaultFormat: 'landscape',
    durations: [15, 30, 60], defaultDuration: 30,
    style: 'sans', accent: '#334155', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Front three-quarter view of the car', title: '{name}', subtitle: 'Built to be noticed', weight: 1.3, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Wheels and stance', title: 'Engineered from the ground up', subtitle: 'Balance, grip and control', weight: 1.1, motion: 'panLeft', transition: 'wipe' },
      { hint: 'Interior or dashboard', title: 'Every detail in reach', subtitle: 'Comfort made for the drive', weight: 1.1, motion: 'panRight', transition: 'slide' },
      { hint: 'Car on the road', title: 'Take the wheel', subtitle: 'Book a test drive at {name}', weight: 1.2, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'event-highlights': {
    category: 'events',
    label: 'Event highlights',
    summary: 'A lively promo or recap for an event: the atmosphere, the people and the date to book.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15, 30, 60], defaultDuration: 30,
    style: 'sans', accent: '#7c3aed', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'Crowd or stage', title: '{name}', subtitle: 'Live, together, unforgettable', weight: 1.2, motion: 'zoomIn', transition: 'cut' },
      { hint: 'Speakers or performers', title: 'The lineup', subtitle: 'Moments you will remember', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Guests enjoying the day', title: 'Connect and celebrate', subtitle: 'Meet people who share your interests', weight: 1.0, motion: 'panRight', transition: 'fade' },
      { hint: 'Venue or stage', title: 'Save the date', subtitle: 'Tickets and details at {name}', weight: 1.1, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'personal-brand-intro': {
    category: 'personal',
    label: 'Personal brand introduction',
    summary: 'A warm introduction for a coach, creator, consultant or freelancer: who you are and how to work with you.',
    formats: ['vertical', 'square', 'landscape'], defaultFormat: 'vertical',
    durations: [15, 30], defaultDuration: 15,
    style: 'sans', accent: '#0d9488', music: 'ambient', endCard: true,
    scenes: [
      { hint: 'You, looking at the camera', title: 'Hi, I am {name}', subtitle: 'Here is how I can help you', weight: 1.2, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Working or at your desk', title: 'What I do', subtitle: 'Clear, practical help you can use', weight: 1.0, motion: 'panLeft', transition: 'slide' },
      { hint: 'Your everyday work or studio', title: 'How I work', subtitle: 'Honest, focused and personal', weight: 1.0, motion: 'panRight', transition: 'fade' },
      { hint: 'Talking or meeting a client', title: 'Let us talk', subtitle: 'Book a call with {name}', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
  'website-hero': {
    category: 'general',
    label: 'Website hero video',
    summary: 'A calm landscape video for the top of a website. Subtle motion and short, clear text.',
    formats: ['landscape'], defaultFormat: 'landscape',
    durations: [15, 30], defaultDuration: 15,
    style: 'sans', accent: '#111827', music: 'off', endCard: false,
    scenes: [
      { hint: 'Wide photo of the business', title: 'Welcome to {name}', subtitle: 'Professional service, clearly explained', weight: 1.3, motion: 'zoomIn', transition: 'fade' },
      { hint: 'Detail or team photo', title: 'What we do', subtitle: 'Clear, honest and built around you', weight: 1.0, motion: 'panLeft', transition: 'fade' },
      { hint: 'Result or happy customer', title: 'Let us talk', subtitle: 'Get in touch today', weight: 1.0, motion: 'zoomOut', transition: 'fade' },
    ],
  },
};

const known = (value, table) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value);
const pick = (value, table, fallback) => (known(value, table) ? value : fallback);
const fileRef = (value) => (typeof value === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(value) ? value : null);
const clamp01 = (n) => Math.min(1, Math.max(0, n));

export function endCardSeconds(duration) {
  return duration >= 30 ? 3.5 : 2.5;
}

function cleanScene(input) {
  const s = input && typeof input === 'object' ? input : {};
  return {
    mediaId: fileRef(s.mediaId),
    hint: cleanText(s.hint, LIMITS.hint),
    title: cleanText(s.title, LIMITS.title),
    subtitle: cleanText(s.subtitle, LIMITS.subtitle),
    motion: pick(s.motion, MOTIONS, 'zoomIn'),
    transition: pick(s.transition, TRANSITIONS, 'fade'),
    weight: clampNumber(s.weight, LIMITS.minWeight, LIMITS.maxWeight, 1),
  };
}

// The saved video, cleaned. Anything unknown or out of range falls back to a safe value, so a bad save cannot break the editor.
export function normalizeVideo(input) {
  const v = input && typeof input === 'object' ? input : {};
  const brand = v.brand && typeof v.brand === 'object' ? v.brand : {};
  const music = v.music && typeof v.music === 'object' ? v.music : {};
  const voice = v.voice && typeof v.voice === 'object' ? v.voice : {};
  const scenes = (Array.isArray(v.scenes) ? v.scenes : []).slice(0, LIMITS.scenes).map(cleanScene);
  const duration = Number(v.duration);
  return {
    version: 1,
    template: known(v.template, TEMPLATES) ? v.template : null,
    format: pick(v.format, FORMATS, 'landscape'),
    duration: DURATIONS.includes(duration) ? duration : 30,
    style: pick(v.style, STYLES, 'sans'),
    brand: {
      name: cleanText(brand.name, LIMITS.brand),
      cta: cleanText(brand.cta, LIMITS.cta) || DEFAULT_CTA,
      color: hexOr(brand.color, DEFAULT_ACCENT),
      logoFileId: fileRef(brand.logoFileId),
    },
    scenes: scenes.length ? scenes : [cleanScene({})],
    endCard: v.endCard !== false,
    music: {
      mode: pick(music.mode, MUSIC_MODES, 'ambient'),
      fileId: fileRef(music.fileId),
      volume: clampNumber(music.volume, 0, 1, LIMITS.defaultVolume),
    },
    voice: {
      mode: pick(voice.mode, VOICE_MODES, 'none'),
      fileId: fileRef(voice.fileId),
      volume: clampNumber(voice.volume, 0, 1, 1),
      duck: voice.duck !== false,
    },
    clipSound: v.clipSound === true,
  };
}

// Lays out every scene on the timeline. Scenes overlap by their transition time, so the video is exactly `duration` long.
// Each scene's length is proportional to its weight. The end card (if on) takes the last few seconds.
export function buildTimeline(input) {
  const v = normalizeVideo(input);
  const total = v.duration;
  const endLen = v.endCard ? endCardSeconds(total) : 0;
  const endOverlap = v.endCard ? END_CARD_FADE : 0;
  const overlaps = v.scenes.map((s, i) => (i === 0 ? 0 : TRANSITIONS[s.transition].seconds));
  const internal = overlaps.reduce((sum, o) => sum + o, 0);
  const mediaTotal = total - endLen + endOverlap + internal;
  const totalWeight = v.scenes.reduce((sum, s) => sum + s.weight, 0);
  const scenes = [];
  v.scenes.forEach((s, i) => {
    const length = (mediaTotal * s.weight) / totalWeight;
    const start = i === 0 ? 0 : scenes[i - 1].start + scenes[i - 1].length - overlaps[i];
    scenes.push({
      index: i, start, length, overlapIn: overlaps[i], transition: s.transition, motion: s.motion,
      mediaId: s.mediaId, title: s.title, subtitle: s.subtitle, hint: s.hint,
    });
  });
  const last = scenes[scenes.length - 1];
  const endCard = v.endCard ? { start: last.start + last.length - endOverlap, length: endLen, overlapIn: endOverlap } : null;
  return { duration: total, format: FORMATS[v.format], formatKey: v.format, scenes, endCard, video: v };
}

// What is on screen at time t: one scene, a transition between two scenes, the fade into the end card, or the end card.
export function stateAt(tl, t) {
  const time = Math.min(Math.max(Number(t) || 0, 0), tl.duration);
  const { scenes, endCard } = tl;
  const lastIndex = scenes.length - 1;
  if (endCard && time >= endCard.start) {
    const p = endCard.overlapIn ? clamp01((time - endCard.start) / endCard.overlapIn) : 1;
    if (p < 1) return { type: 'end-in', from: lastIndex, fromLocal: time - scenes[lastIndex].start, p, transition: 'fade' };
    return { type: 'end', local: time - endCard.start, progress: clamp01((time - endCard.start) / endCard.length) };
  }
  let idx = 0;
  for (let i = 1; i < scenes.length; i++) if (scenes[i].start <= time) idx = i;
  const s = scenes[idx];
  if (idx > 0 && s.overlapIn > 0 && time < s.start + s.overlapIn) {
    return {
      type: 'transition', from: idx - 1, to: idx, transition: s.transition,
      p: clamp01((time - s.start) / s.overlapIn),
      fromLocal: time - scenes[idx - 1].start, toLocal: time - s.start,
    };
  }
  return { type: 'scene', scene: idx, local: time - s.start, progress: clamp01((time - s.start) / s.length) };
}

// Where the text and corner label sit, as fractions of the frame. Vertical video keeps the bottom clear for platform controls.
export function layoutFor(format) {
  const { width: W, height: H } = format;
  const short = Math.min(W, H);
  const vertical = H > W;
  const margin = Math.round(short * 0.07);
  return {
    margin,
    titleSize: Math.round(short * (vertical ? 0.085 : 0.075)),
    subtitleSize: Math.round(short * (vertical ? 0.042 : 0.038)),
    brandSize: Math.round(short * 0.036),
    textWidth: Math.round(W * (vertical ? 0.84 : 0.6)),
    textX: margin,
    textBottom: Math.round(H * (vertical ? 0.27 : 0.16)),
    logoHeight: Math.round(H * 0.075),
  };
}

export function applyTemplate(input, key) {
  const tpl = known(key, TEMPLATES) ? TEMPLATES[key] : null;
  const base = normalizeVideo(input);
  if (!tpl) return base;
  const name = base.brand.name || 'our business';
  const fill = (s) => s.replace(/\{name\}/g, name);
  const previous = base.template ? TEMPLATES[base.template] : null;
  const keepColour = previous && base.brand.color !== previous.accent;
  const media = base.scenes.map((s) => s.mediaId);
  return normalizeVideo({
    ...base,
    template: key,
    format: tpl.formats.includes(base.format) ? base.format : tpl.defaultFormat,
    duration: tpl.durations.includes(base.duration) ? base.duration : tpl.defaultDuration,
    style: tpl.style,
    endCard: tpl.endCard,
    brand: { ...base.brand, color: keepColour ? base.brand.color : tpl.accent },
    music: { ...base.music, mode: tpl.music },
    scenes: tpl.scenes.map((s, i) => ({
      mediaId: media[i] || null, hint: s.hint, title: fill(s.title), subtitle: fill(s.subtitle),
      weight: s.weight, motion: s.motion, transition: s.transition,
    })),
  });
}

// A new video for a service: Website Builder starts landscape, Social Media Design starts vertical.
export function defaultVideo(serviceKey) {
  const social = serviceKey === 'social-media-design';
  const base = normalizeVideo({
    format: social ? 'vertical' : 'landscape',
    duration: social ? 15 : 30,
  });
  return applyTemplate(base, social ? 'airbnb-teaser' : 'luxury-hotel');
}

// Moves the scene at index `from` to index `to`. Returns the cleaned video; an out-of-range move changes nothing.
export function reorderScenes(input, from, to) {
  const v = normalizeVideo(input);
  const n = v.scenes.length;
  const valid = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= 0 && from < n && to < n && from !== to;
  if (!valid) return v;
  const scenes = v.scenes.slice();
  const [moved] = scenes.splice(from, 1);
  scenes.splice(to, 0, moved);
  return normalizeVideo({ ...v, scenes });
}

// Copies of files belong to one project, so a duplicate drops the references and the owner chooses files again.
export function detachFiles(input) {
  const v = normalizeVideo(input);
  return normalizeVideo({
    ...v,
    brand: { ...v.brand, logoFileId: null },
    music: { ...v.music, fileId: null },
    voice: { ...v.voice, fileId: null },
    scenes: v.scenes.map((s) => ({ ...s, mediaId: null })),
  });
}

// Plain-language checks shown above the editor. Warnings do not block export; the owner decides.
export function videoIssues(input) {
  const v = normalizeVideo(input);
  const tl = buildTimeline(v);
  const out = [];
  const empty = v.scenes.filter((s) => !s.mediaId).length;
  if (empty) {
    out.push({ level: 'info', text: `${empty} scene${empty === 1 ? ' has' : 's have'} no photo or clip yet. They will show the brand colour until you choose one.` });
  }
  for (const s of tl.scenes) {
    if (s.length < LIMITS.minSceneSeconds) {
      out.push({ level: 'warn', text: `Scene ${s.index + 1} is only ${s.length.toFixed(1)} seconds. Use fewer scenes or a longer video.` });
    }
    if (/^(add|replace)\s/i.test(s.subtitle) || /^(add|replace)\s/i.test(s.title)) {
      out.push({ level: 'warn', text: `Scene ${s.index + 1} still has placeholder text. Replace it before you export.` });
    }
  }
  if (v.music.mode === 'upload' && !v.music.fileId) {
    out.push({ level: 'warn', text: 'Choose an uploaded track, or pick another music option.' });
  }
  if (v.voice.mode === 'upload' && !v.voice.fileId) {
    out.push({ level: 'warn', text: 'Choose a narration file or record one, or set the voice-over to none.' });
  }
  if (!v.brand.name) {
    out.push({ level: 'info', text: 'Add a property or business name. It appears in the corner and on the end card.' });
  }
  return out;
}

const RECORDER_TYPES = [
  { mime: 'video/mp4', type: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', type: 'video/webm', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', type: 'video/webm', ext: 'webm' },
  { mime: 'video/webm', type: 'video/webm', ext: 'webm' },
];

// The first recording format the browser supports, or null. MP4 is preferred when available, since most platforms accept it.
export function pickRecorderType(isSupported) {
  return RECORDER_TYPES.find((c) => isSupported(c.mime)) || null;
}

const VOICE_RECORDER_TYPES = [
  { mime: 'audio/mp4', ext: 'm4a', type: 'audio/mp4' },
  { mime: 'audio/webm;codecs=opus', ext: 'webm', type: 'audio/webm' },
  { mime: 'audio/webm', ext: 'webm', type: 'audio/webm' },
];

// The first voice-recording format the browser supports, or null. Each type is one the project library accepts.
export function pickVoiceRecorderType(isSupported) {
  return VOICE_RECORDER_TYPES.find((c) => isSupported(c.mime)) || null;
}

export function exportFileName(brandName, formatKey, duration, ext) {
  return `${slugify(brandName || 'video')}-${formatKey}-${duration}s.${ext}`;
}
