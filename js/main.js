/* ============================================================
   CHATLY — Frontend interactions
   Vanilla JavaScript for the interface. Accounts and sessions are
   handled by Supabase Auth; conversations remain in this browser.
   ============================================================ */
"use strict";

import { supabase, isSupabaseConfigured } from "./supabase.js";

/* ------------------------------------------------------------
   Small DOM / storage helpers
   ------------------------------------------------------------ */
const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

const safeStore = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      /* Storage can be unavailable — the preview still works in-memory. */
    }
  },
  getJSON(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch (error) {
      return null;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      /* Ignore. */
    }
  },
};

const STORAGE = {
  theme: "chatly-theme",
  settings: "chatly-settings",
  user: "chatly-profile-v2",
  version: "chatly-data-version",
};

/* Keys from earlier builds. They are removed once so a previous demo
   persona or seeded conversation can never reappear in the inbox. */
const LEGACY_STORAGE_KEYS = [
  "chatly-user",
  "chatly-conversations",
  "chatly-messages",
  "chatly-contacts",
];
const DATA_VERSION = "2";

const escapeHtml = (value = "") =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const uid = (prefix = "m") => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const truncate = (value = "", length = 90) => {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
};

const formatClock = (date = new Date()) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date);

function formatMessageDate(date = new Date()) {
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startOfToday - startOfDate) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

const getInitials = (name = "") =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "?";

const icon = (name, className = "") =>
  `<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

/* ------------------------------------------------------------
   Local defaults & empty data
   ------------------------------------------------------------ */
const DEFAULT_SETTINGS = {
  notifications: true,
  sounds: true,
  previews: true,
  showOnline: true,
  readReceipts: true,
  mediaAutoDownload: false,
  enterToSend: true,
};

/* A neutral profile. Nothing is filled in until the person signs in,
   registers, continues as a guest, or edits their profile. */
const EMPTY_USER = {
  name: "",
  handle: "",
  email: "",
  phone: "",
  role: "",
  company: "",
  location: "",
  timezone: "",
  bio: "",
  tone: "indigo",
};

const CONVERSATION_TONES = ["violet", "ocean", "mint", "rose", "teal", "amber", "sunset", "slate", "sky"];

function createUser(overrides = {}) {
  return { ...EMPTY_USER, ...overrides };
}

function slugifyHandle(value = "") {
  return (
    String(value)
      .toLowerCase()
      .replace(/^@+/, "")
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, 24) || "you"
  );
}

function identityFromEmail(email = "") {
  const clean = String(email).trim();
  const local = clean.split("@")[0] || "";
  const words = local.replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return {
    name: words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") || "You",
    handle: slugifyHandle(local),
    email: clean,
  };
}

function toneFor(value = "") {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return CONVERSATION_TONES[hash % CONVERSATION_TONES.length];
}

const EMOJIS = [
  "😀", "😄", "😁", "😊", "🙂", "😉", "😍", "🥰",
  "😘", "😎", "🤩", "🥳", "😂", "🤣", "😅", "😇",
  "🤗", "🤔", "😐", "😴", "😮", "😲", "🥺", "😢",
  "😭", "😤", "🤯", "🫶", "👍", "👎", "👏", "🙌",
  "🙏", "💪", "🤝", "👋", "✌️", "🤞", "❤️", "🧡",
  "💛", "💚", "💙", "💜", "🤍", "💕", "💖", "✨",
  "🔥", "🎉", "🎊", "☀️", "🌙", "⭐", "🌈", "☕",
  "🍕", "🍜", "🍰", "🥐", "🥂", "🍵", "⚡", "💯",
  "✅", "🚀", "💡", "📌", "📷", "🎧", "🌿", "🏙️",
];

const REACTION_EMOJIS = ["❤️", "😂", "👍", "🎉", "😮", "🙏"];

/* ------------------------------------------------------------
   Application state
   ------------------------------------------------------------ */
const state = {
  conversations: [],
  messages: {},
  activeId: null,
  filter: "all",
  query: "",
  replyTo: null,
  pendingImages: [],
  theme: "system",
  settings: { ...DEFAULT_SETTINGS },
  user: createUser(),
  authUserId: null,
  mobileView: "list",
  messageMenuId: null,
  reactionMenuId: null,
  toastTimer: null,
};

const dom = {};

/* ------------------------------------------------------------
   Theme
   ------------------------------------------------------------ */
function effectiveTheme() {
  if (state.theme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return state.theme;
}

function paintTheme() {
  const theme = effectiveTheme();
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  $$("[data-theme-value]").forEach((button) => {
    const selected = button.dataset.themeValue === state.theme;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });

  $$("[data-theme-toggle]").forEach((button) => {
    button.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
    );
  });
}

function setTheme(preference, { announce = false } = {}) {
  state.theme = preference;
  safeStore.set(STORAGE.theme, preference);
  paintTheme();

  if (announce) {
    const label =
      preference === "system"
        ? "Appearance now follows your system"
        : `Switched to ${preference} appearance`;
    showToast(label, "sun");
  }
}

function toggleTheme() {
  setTheme(effectiveTheme() === "dark" ? "light" : "dark");
}

/* ------------------------------------------------------------
   Boot-time preferences (runs after the deferred script is parsed)
   ------------------------------------------------------------ */
const storedTheme = safeStore.get(STORAGE.theme);
state.theme = ["light", "dark", "system"].includes(storedTheme) ? storedTheme : "system";
document.documentElement.dataset.theme = effectiveTheme();

const storedSettings = safeStore.getJSON(STORAGE.settings);
if (storedSettings && typeof storedSettings === "object") {
  state.settings = { ...DEFAULT_SETTINGS, ...storedSettings };
}

/* One-time cleanup for browsers that still hold the old demo profile or
   seeded conversations. Theme and preference choices are kept. */
LEGACY_STORAGE_KEYS.forEach((key) => safeStore.remove(key));
if (safeStore.get(STORAGE.version) !== DATA_VERSION) {
  safeStore.remove(STORAGE.user);
  safeStore.set(STORAGE.version, DATA_VERSION);
}

/* ------------------------------------------------------------
   Shared UI helpers
   ------------------------------------------------------------ */
function avatarMarkup({ initials = "?", tone = "violet", online = false, group = false, className = "" } = {}) {
  const presence = group
    ? `<span class="avatar__badge">${icon("users")}</span>`
    : online
      ? '<span class="presence presence--online"></span>'
      : "";
  return `<span class="avatar avatar--${tone} ${className}"><span class="avatar__initials">${escapeHtml(initials)}</span>${presence}</span>`;
}

const AVATAR_SIZES = new Set(["avatar--xs", "avatar--sm", "avatar--md", "avatar--lg", "avatar--xl"]);

function paintAvatar(element, { initials, tone = "violet", online = false, group = false }) {
  if (!element) return;

  /* Keep layout classes (e.g. profile-hero__avatar) while swapping the tone. */
  Array.from(element.classList).forEach((className) => {
    if (className.startsWith("avatar--") && !AVATAR_SIZES.has(className)) {
      element.classList.remove(className);
    }
  });
  element.classList.add("avatar", `avatar--${tone}`);

  element.innerHTML = `<span class="avatar__initials">${escapeHtml(initials)}</span>${
    group
      ? `<span class="avatar__badge">${icon("users")}</span>`
      : online
        ? '<span class="presence presence--online"></span>'
        : ""
  }`;
}

function getConversation(id = state.activeId) {
  return state.conversations.find((conversation) => conversation.id === id) || null;
}

function getLastMessage(conversation) {
  const messages = state.messages[conversation.id] || [];
  return messages.length ? messages[messages.length - 1] : null;
}

function conversationPreview(conversation) {
  const last = getLastMessage(conversation);
  if (!last) return "No messages yet";

  if (!state.settings.previews && last.from !== "me") return "New message";

  let prefix = "";
  if (last.from === "me") prefix = "You: ";
  else if (conversation.type === "group" && last.sender) prefix = `${last.sender.split(" ")[0]}: `;

  let body;
  if (last.image) body = last.text ? "Photo" : "Photo";
  else body = last.text || "Message";

  return `${prefix}${body}`.replace(/\s+/g, " ").trim();
}

function conversationTime(conversation) {
  const last = getLastMessage(conversation);
  if (!last) return "";
  if (last.date === "Today") return last.time;
  return last.date;
}

function sortedConversations() {
  return [...state.conversations].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return Number(b.pinned) - Number(a.pinned);
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

function getFilteredConversations() {
  const term = state.query.trim().toLowerCase();
  return sortedConversations().filter((conversation) => {
    if (state.filter === "unread" && !conversation.unread) return false;
    if (state.filter === "groups" && conversation.type !== "group") return false;
    if (!term) return true;

    const last = getLastMessage(conversation);
    const haystack = [
      conversation.name,
      conversation.handle,
      conversation.role,
      conversation.company,
      last?.text || "",
      last?.sender || "",
    ]
      .join(" ")
      .toLowerCase();

    return haystack.includes(term);
  });
}

function totalUnread() {
  return state.conversations.reduce((sum, conversation) => sum + (conversation.unread || 0), 0);
}

/* ------------------------------------------------------------
   Toasts
   ------------------------------------------------------------ */
function showToast(message, iconName = "check", variant = "") {
  if (!dom.toastStack) return;
  const toast = document.createElement("div");
  toast.className = `toast${variant ? ` toast--${variant}` : ""}`;
  toast.innerHTML = `<span class="toast__icon">${icon(iconName)}</span><span>${escapeHtml(message)}</span>`;
  dom.toastStack.appendChild(toast);

  window.setTimeout(() => {
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 220);
  }, 2600);
}

/* ------------------------------------------------------------
   Conversation list
   ------------------------------------------------------------ */
function renderConversations() {
  if (!dom.conversationList) return;

  const conversations = getFilteredConversations();
  const unread = totalUnread();
  const labels = {
    all: "Recent",
    unread: "Unread chats",
    groups: "Group chats",
  };

  dom.listTitle.textContent = state.query.trim() ? "Search results" : labels[state.filter];
  dom.listCount.textContent = `${conversations.length} ${conversations.length === 1 ? "chat" : "chats"}`;
  dom.unreadCount.textContent = unread > 99 ? "99+" : String(unread);
  dom.unreadCount.hidden = unread === 0;

  /* Two different empty states: a quiet inbox with no conversations at all,
     versus a filter/search that simply matched nothing. */
  const hasConversations = state.conversations.length > 0;
  if (dom.inboxEmpty) dom.inboxEmpty.hidden = hasConversations;
  dom.listEmpty.hidden = !hasConversations || conversations.length > 0;
  dom.conversationList.hidden = conversations.length === 0;

  dom.conversationList.innerHTML = conversations
    .map((conversation, index) => {
      const isActive = conversation.id === state.activeId;
      const preview = conversationPreview(conversation);
      const time = conversationTime(conversation);
      const unreadBadge = conversation.unread
        ? `<span class="conversation__badge">${conversation.unread > 99 ? "99+" : conversation.unread}</span>`
        : "";
      const mutedIcon = conversation.muted
        ? `<span class="conversation__muted" title="Muted">${icon("bell-off")}</span>`
        : "";
      const pinIcon = conversation.pinned ? icon("map-pin") : "";

      return `
        <button
          class="conversation${isActive ? " is-active" : ""}${conversation.unread ? " has-unread" : ""}"
          type="button"
          role="listitem"
          data-conversation-id="${conversation.id}"
          aria-current="${isActive ? "true" : "false"}"
          aria-label="${escapeHtml(conversation.name)}${conversation.unread ? `, ${conversation.unread} unread` : ""}"
          style="animation-delay:${Math.min(index, 7) * 26}ms"
        >
          ${avatarMarkup({
            initials: conversation.initials,
            tone: conversation.tone,
            online: conversation.online,
            group: conversation.type === "group",
          })}
          <span class="conversation__content">
            <span class="conversation__top">
              <span class="conversation__name">${escapeHtml(conversation.name)}${pinIcon}</span>
              <span class="conversation__time">${escapeHtml(time)}</span>
            </span>
            <span class="conversation__bottom">
              <span class="conversation__preview">${escapeHtml(preview)}</span>
              <span class="conversation__meta">${mutedIcon}${unreadBadge}</span>
            </span>
          </span>
        </button>
      `;
    })
    .join("");
}

/* ------------------------------------------------------------
   Chat thread
   ------------------------------------------------------------ */
function messageAuthor(conversation, message) {
  if (message.sender) {
    return {
      name: message.sender,
      initials: message.senderInitials || getInitials(message.sender),
      tone: message.senderTone || conversation.tone,
      online: false,
    };
  }
  return {
    name: conversation.name,
    initials: conversation.initials,
    tone: conversation.tone,
    online: conversation.online,
  };
}

function renderReplyQuote(reply) {
  if (!reply) return "";
  return `
    <button class="reply-quote" type="button" data-jump-to="${escapeHtml(reply.id)}" aria-label="Go to replied message">
      <span class="reply-quote__name">${escapeHtml(reply.name)}</span>
      <span class="reply-quote__text">${escapeHtml(truncate(reply.text, 96))}</span>
    </button>
  `;
}

function renderReactions(message) {
  if (!message.reactions || message.reactions.length === 0) return "";
  return `
    <div class="message__reactions">
      ${message.reactions
        .map(
          (reaction) => `
            <button class="reaction-chip${reaction.mine ? " is-mine" : ""}" type="button"
              data-reaction-toggle="${escapeHtml(message.id)}"
              data-emoji="${escapeHtml(reaction.emoji)}"
              aria-label="React with ${escapeHtml(reaction.emoji)}, ${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}"
              aria-pressed="${reaction.mine}">
              <span>${reaction.emoji}</span>${reaction.count}
            </button>
          `
        )
        .join("")}
    </div>
  `;
}

function renderMessage(conversation, message) {
  const outgoing = message.from === "me";
  const author = messageAuthor(conversation, message);
  const showSender = conversation.type === "group" && !outgoing;
  const bubbleClasses = `message__bubble${message.image ? " message__bubble--media" : ""}`;
  const reply = renderReplyQuote(message.replyTo);
  const reactions = renderReactions(message);

  const media = message.image
    ? `<button class="message__media-btn" type="button"
         data-lightbox-src="${escapeHtml(message.image)}"
         data-lightbox-caption="${escapeHtml(message.text || "Shared image")}"
         aria-label="Open shared image">
         <img src="${escapeHtml(message.image)}" alt="${escapeHtml(
           message.image.startsWith("data:") ? "Attached image" : "Shared image"
         )}" loading="lazy" />
       </button>`
    : "";

  const text = message.text ? `<div class="message__text">${escapeHtml(message.text)}</div>` : "";
  const ticks =
    outgoing && state.settings.readReceipts
      ? `<span class="message__ticks" title="Read">${icon("check-check")}</span>`
      : "";

  return `
    <article class="message${outgoing ? " message--out" : ""}" data-message-id="${escapeHtml(message.id)}">
      ${
        outgoing
          ? ""
          : avatarMarkup({
              initials: author.initials,
              tone: author.tone,
              className: "message__avatar",
            })
      }
      <div class="message__body">
        ${showSender ? `<span class="message__sender">${escapeHtml(author.name)}</span>` : ""}
        <div class="${bubbleClasses}">
          ${reply}
          ${media}
          ${text}
        </div>
        ${reactions}
        <div class="message__meta">
          <span>${escapeHtml(message.time)}</span>
          ${ticks}
        </div>
        <div class="message__actions" aria-label="Message actions">
          <button class="icon-btn" type="button" data-msg-action="react" data-id="${escapeHtml(message.id)}" aria-label="React to message" title="React">
            ${icon("smile")}
          </button>
          <button class="icon-btn" type="button" data-msg-action="reply" data-id="${escapeHtml(message.id)}" aria-label="Reply to message" title="Reply">
            ${icon("reply")}
          </button>
          <button class="icon-btn" type="button" data-msg-action="menu" data-id="${escapeHtml(message.id)}" aria-label="More message options" title="More">
            ${icon("more")}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderMessages({ scrollToBottom = false } = {}) {
  const conversation = getConversation();
  if (!conversation || !dom.chatThread) return;

  const messages = state.messages[conversation.id] || [];
  const previousScroll = dom.chatScroll.scrollTop;
  let currentDate = "";
  let markup = "";

  messages.forEach((message) => {
    if (message.date !== currentDate) {
      currentDate = message.date;
      markup += `<div class="date-divider"><span>${escapeHtml(currentDate)}</span></div>`;
    }
    markup += renderMessage(conversation, message);
  });

  if (!messages.length) {
    const firstName = conversation.name.trim().split(/\s+/)[0] || conversation.name;
    markup = `
      <div class="date-divider"><span>Today</span></div>
      <div class="thread-empty">
        <p>This is the start of your conversation with ${escapeHtml(firstName)}. Say hello.</p>
      </div>
    `;
  }

  dom.chatThread.innerHTML = markup;

  requestAnimationFrame(() => {
    if (scrollToBottom) {
      dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
    } else {
      dom.chatScroll.scrollTop = previousScroll;
    }
  });
}

function scrollThreadToBottom() {
  requestAnimationFrame(() => {
    if (dom.chatScroll) dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
  });
}

function jumpToMessage(id) {
  closeAllPopovers();
  const target = dom.chatThread?.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.remove("is-highlighted");
  void target.offsetWidth;
  target.classList.add("is-highlighted");
  window.setTimeout(() => target.classList.remove("is-highlighted"), 1400);
}

function setHeader(conversation) {
  if (!conversation) return;
  paintAvatar(dom.chatAvatar, {
    initials: conversation.initials,
    tone: conversation.tone,
    online: conversation.online,
    group: conversation.type === "group",
  });
  dom.chatAvatar.classList.add("avatar--md");
  dom.chatName.textContent = conversation.name;

  const statusText =
    conversation.type === "group"
      ? conversation.lastSeen || `${conversation.participants?.length || 0} members`
      : conversation.lastSeen || "No messages yet";

  dom.chatStatus.classList.toggle("is-offline", !conversation.online);
  dom.chatStatus.innerHTML = `<i class="status-dot"></i>${escapeHtml(statusText)}`;
  dom.messageInput.placeholder = `Message ${conversation.name}…`;

  if (dom.chatMuteItem) {
    dom.chatMuteItem.innerHTML = `${icon(conversation.muted ? "bell" : "bell-off")} ${
      conversation.muted ? "Unmute notifications" : "Mute notifications"
    }`;
  }
}

function renderChat({ scrollToBottom = false } = {}) {
  const conversation = getConversation();

  if (!conversation) {
    dom.chatActive.hidden = true;
    dom.chatEmpty.hidden = false;
    if (dom.emptyListBtn) dom.emptyListBtn.hidden = state.conversations.length === 0;
    dom.detailsContent.innerHTML = `
      <div class="details-empty">
        <span class="details-empty__icon">${icon("message-circle")}</span>
        <strong>No conversation selected</strong>
        <p>Choose a chat to see contact details, shared media and files.</p>
      </div>
    `;
    document.title = "Chatly — Conversations, elevated";
    return;
  }

  dom.chatEmpty.hidden = true;
  dom.chatActive.hidden = false;
  setHeader(conversation);
  renderMessages({ scrollToBottom });
  updateComposerState();
  document.title = `${conversation.name} · Chatly`;
}

/* ------------------------------------------------------------
   Conversation details panel
   ------------------------------------------------------------ */
function fileIcon(type = "") {
  if (type === "image") return "image";
  if (type === "video") return "video";
  if (type === "audio") return "volume";
  return "file-text";
}

function renderDetails() {
  if (!dom.detailsContent) return;
  const conversation = getConversation();

  if (!conversation) {
    dom.detailsContent.innerHTML = `
      <div class="details-empty">
        <span class="details-empty__icon">${icon("message-circle")}</span>
        <strong>No conversation selected</strong>
        <p>Choose a chat to see contact details, shared media and files.</p>
      </div>
    `;
    return;
  }

  const isGroup = conversation.type === "group";
  const members = conversation.participants || [];
  const onlineCount = members.filter((member) => member.online).length;
  const media = conversation.media || [];
  const files = conversation.files || [];

  const directMeta = [
    { icon: "mail", value: conversation.email },
    { icon: "phone", value: conversation.phone },
    { icon: "map-pin", value: conversation.location },
    { icon: "clock", value: conversation.timezone },
  ].filter((row) => row.value);

  const metaRows = isGroup
    ? `
      <div class="meta-row">${icon("users")}<span>${members.length} member${members.length === 1 ? "" : "s"}</span></div>
      ${conversation.location ? `<div class="meta-row">${icon("map-pin")}<span>${escapeHtml(conversation.location)}</span></div>` : ""}
      ${conversation.timezone ? `<div class="meta-row">${icon("globe")}<span>${escapeHtml(conversation.timezone)}</span></div>` : ""}
    `
    : directMeta.length
      ? directMeta
          .map((row) => `<div class="meta-row">${icon(row.icon)}<span>${escapeHtml(row.value)}</span></div>`)
          .join("")
      : `<p class="details-bio" style="font-size:.68rem">No contact details yet.</p>`;

  const mediaMarkup = media.length
    ? media
        .map(
          (src) => `
            <button class="media-thumb" type="button"
              data-lightbox-src="${escapeHtml(src)}"
              data-lightbox-caption="Shared in ${escapeHtml(conversation.name)}"
              aria-label="Open shared media">
              <img src="${escapeHtml(src)}" alt="Shared media in ${escapeHtml(conversation.name)}" loading="lazy" />
            </button>
          `
        )
        .join("")
    : `<p class="details-bio" style="grid-column:1/-1;font-size:.68rem">No shared media yet.</p>`;

  const filesMarkup = files.length
    ? files
        .map(
          (file) => `
            <button class="file-row" type="button" data-details-file="${escapeHtml(file.name)}">
              <span class="file-row__icon">${icon(fileIcon(file.type))}</span>
              <span class="file-row__meta">
                <strong>${escapeHtml(file.name)}</strong>
                <span>${escapeHtml(file.meta)}</span>
              </span>
              ${icon("chevron-right")}
            </button>
          `
        )
        .join("")
    : `<p class="details-bio" style="font-size:.68rem">No files shared yet.</p>`;

  const membersMarkup = isGroup
    ? `
      <section class="details-section">
        <div class="section-title">Members <span>${members.length}</span></div>
        <div class="member-list">
          ${
            members.length
              ? members
                  .map(
                    (member) => `
                      <div class="member-row">
                        ${avatarMarkup({
                          initials: member.initials,
                          tone: member.tone,
                          online: member.online,
                        })}
                        <span class="member-row__meta">
                          <strong>${escapeHtml(member.name)}${member.me ? " (you)" : ""}</strong>
                          <span>${escapeHtml(member.role)}</span>
                        </span>
                        ${member.online ? `<span class="pill pill--brand">online</span>` : ""}
                      </div>
                    `
                  )
                  .join("")
              : `<p class="details-bio" style="font-size:.68rem">No members yet.</p>`
          }
        </div>
      </section>
    `
    : "";

  const directRole = [conversation.role, conversation.company].filter(Boolean).join(" at ");
  const roleLine = isGroup
    ? [conversation.handle, `${members.length} member${members.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")
    : [conversation.handle, directRole].filter(Boolean).join(" · ") || "Direct conversation";
  const presenceText = isGroup
    ? conversation.lastSeen || `${members.length} member${members.length === 1 ? "" : "s"}`
    : conversation.lastSeen || "No messages yet";

  dom.detailsContent.innerHTML = `
    <div class="details-hero">
      <div class="details-hero__cover avatar--${conversation.tone}"></div>
      <span class="avatar details-hero__avatar avatar--${conversation.tone}">
        <span class="avatar__initials">${escapeHtml(conversation.initials)}</span>
        ${isGroup ? `<span class="avatar__badge">${icon("users")}</span>` : conversation.online ? '<span class="presence presence--online"></span>' : ""}
      </span>
      <h2>${escapeHtml(conversation.name)}</h2>
      <p class="details-hero__role">${escapeHtml(roleLine)}</p>
      <span class="status-pill${conversation.online ? "" : " is-offline"}">
        <i></i>${escapeHtml(isGroup && conversation.online && onlineCount ? `${onlineCount} online` : presenceText)}
      </span>
      <div class="details-actions">
        <button class="details-action" type="button" data-details-action="message">
          ${icon("message")}<span>Message</span>
        </button>
        <button class="details-action" type="button" data-details-action="${isGroup ? "members" : "call"}">
          ${icon(isGroup ? "users" : "phone")}<span>${isGroup ? "Members" : "Call"}</span>
        </button>
        <button class="details-action" type="button" data-details-action="mute">
          ${icon(conversation.muted ? "bell" : "bell-off")}<span>${conversation.muted ? "Unmute" : "Mute"}</span>
        </button>
      </div>
    </div>

    <section class="details-section">
      <div class="section-title">About</div>
      <p class="details-bio">${escapeHtml(conversation.bio || "No bio yet.")}</p>
      <div class="meta-list">${metaRows}</div>
    </section>

    <section class="details-section">
      <div class="section-title">Shared media <span>${media.length}</span></div>
      <div class="media-grid">${mediaMarkup}</div>
    </section>

    <section class="details-section">
      <div class="section-title">Files <span>${files.length}</span></div>
      ${filesMarkup}
    </section>

    ${membersMarkup}

    <section class="details-section">
      <div class="section-title">Conversation</div>
      <div class="details-toggle-row">
        <div class="details-toggle-row__text">
          <strong>Notifications</strong>
          <span>${conversation.muted ? "Muted for this chat" : "You'll be notified of new messages"}</span>
        </div>
        <button class="switch" type="button" role="switch" aria-checked="${!conversation.muted}" data-details-action="mute" aria-label="Toggle conversation notifications"><span></span></button>
      </div>
    </section>
  `;
}

/* ------------------------------------------------------------
   User + settings UI sync
   ------------------------------------------------------------ */
function renderProfileStats() {
  if (!dom.statMessages) return;
  const messages = Object.values(state.messages).flat();
  const sent = messages.filter((message) => message.from === "me").length;
  const photos = messages.filter((message) => message.image).length;
  dom.statMessages.textContent = sent.toLocaleString();
  if (dom.statPhotos) dom.statPhotos.textContent = photos.toLocaleString();
  if (dom.statConversations) dom.statConversations.textContent = state.conversations.length.toLocaleString();
}

function syncUserUI() {
  const user = state.user;
  const displayName = (user.name || "").trim() || "You";
  const displayEmail = (user.email || "").trim() || "Your account";
  const displayHandle = (user.handle || "").trim() || "you";
  const initials = getInitials(displayName);

  if (dom.sidebarName) dom.sidebarName.textContent = displayName;
  if (dom.menuName) dom.menuName.textContent = displayName;
  if (dom.menuEmail) dom.menuEmail.textContent = displayEmail;
  if (dom.settingsUserName) dom.settingsUserName.textContent = displayName;
  if (dom.settingsUserEmail) dom.settingsUserEmail.textContent = displayEmail;

  paintAvatar(dom.sidebarAvatar, { initials, tone: user.tone, online: true });
  dom.sidebarAvatar?.classList.add("avatar--sm");
  paintAvatar(dom.menuAvatar, { initials, tone: user.tone });
  dom.menuAvatar?.classList.add("avatar--xs");
  paintAvatar(dom.profileAvatar, { initials, tone: user.tone, online: true });
  dom.profileAvatar?.classList.add("avatar--xl");
  paintAvatar(dom.settingsAvatar, { initials, tone: user.tone });
  dom.settingsAvatar?.classList.add("avatar--sm");

  if (dom.profileHandle) dom.profileHandle.textContent = `@${displayHandle}`;
  if (dom.profileName) dom.profileName.textContent = displayName;
  if (dom.profileRoleLine) {
    const role = [user.role, user.company].filter(Boolean).join(" at ");
    dom.profileRoleLine.textContent = role ? ` · ${role}` : " · Add your role and company";
  }
  if (dom.profileBioShort) {
    dom.profileBioShort.textContent = user.bio || "Tell people a little about yourself.";
  }

  renderProfileStats();
}

function populateProfileForm() {
  if (!dom.profileForm) return;
  const fields = {
    name: state.user.name,
    handle: state.user.handle,
    email: state.user.email,
    phone: state.user.phone,
    role: state.user.role,
    company: state.user.company,
    location: state.user.location,
    timezone: state.user.timezone,
    bio: state.user.bio,
  };

  Object.entries(fields).forEach(([name, value]) => {
    const input = dom.profileForm.elements.namedItem(name);
    if (input) input.value = value || "";
  });

  if (dom.bioCount) dom.bioCount.textContent = String((state.user.bio || "").length);
  $$(".field.is-invalid", dom.profileForm).forEach((field) => field.classList.remove("is-invalid"));
}

function syncSettingsUI() {
  document.body.classList.toggle("hide-presence", !state.settings.showOnline);

  $$("[data-setting]").forEach((button) => {
    const key = button.dataset.setting;
    button.setAttribute("aria-checked", String(Boolean(state.settings[key])));
  });

  if (dom.composerHint) {
    dom.composerHint.textContent = state.settings.enterToSend
      ? "Enter to send · Shift + Enter for a new line"
      : "Shift + Enter to send · Enter for a new line";
  }
}

function saveSettings() {
  safeStore.set(STORAGE.settings, JSON.stringify(state.settings));
}

/* ------------------------------------------------------------
   Pages (Profile & Settings)
   ------------------------------------------------------------ */
function openPage(pageName) {
  closeAllPopovers();
  closeDetailsDrawer();
  const page = pageName === "profile" ? dom.profilePage : dom.settingsPage;
  if (!page) return;

  if (pageName === "profile") populateProfileForm();
  page.hidden = false;
  const scroller = $(".page__scroll", page);
  if (scroller) scroller.scrollTop = 0;
  $$(".page", document).forEach((other) => {
    if (other !== page) other.hidden = true;
  });
}

function closePages() {
  dom.profilePage.hidden = true;
  dom.settingsPage.hidden = true;
}

/* ------------------------------------------------------------
   Navigation & conversation switching
   ------------------------------------------------------------ */
function syncMobileLayout() {
  if (!dom.app) return;
  const mobile = window.innerWidth <= 820;
  dom.app.classList.toggle("mobile-view-chat", mobile && state.mobileView === "chat");
}

function openConversation(id) {
  const conversation = getConversation(id);
  if (!conversation) return;

  state.activeId = id;
  conversation.unread = 0;
  state.replyTo = null;
  clearPendingImages();
  if (dom.messageInput) {
    dom.messageInput.value = "";
    autosizeComposer();
  }

  state.mobileView = window.innerWidth <= 820 ? "chat" : state.mobileView;
  syncMobileLayout();
  closeDetailsDrawer();
  closeAllPopovers();
  renderConversations();
  renderChat({ scrollToBottom: true });
  renderDetails();
  updateComposerState();

  if (window.innerWidth > 820) {
    dom.messageInput?.focus({ preventScroll: true });
  }
}

function goBackToList() {
  state.mobileView = "list";
  syncMobileLayout();
  closeDetailsDrawer();
}

function closeConversation() {
  state.activeId = null;
  state.replyTo = null;
  clearPendingImages();
  dom.messageInput.value = "";
  autosizeComposer();
  updateComposerState();
  renderConversations();
  renderChat();
  state.mobileView = window.innerWidth <= 820 ? "chat" : state.mobileView;
  syncMobileLayout();
  closeAllPopovers();
}

/* ------------------------------------------------------------
   Details drawer
   ------------------------------------------------------------ */
function detailsIsOpen() {
  if (!dom.app) return false;
  if (window.innerWidth <= 1280) return dom.app.classList.contains("details-open");
  return !dom.app.classList.contains("details-hidden");
}

function setDetailsOpen(open) {
  if (!dom.app) return;
  if (window.innerWidth <= 1280) {
    dom.app.classList.toggle("details-open", open);
    document.body.classList.toggle("drawer-open", open);
  } else {
    dom.app.classList.toggle("details-hidden", !open);
    document.body.classList.remove("drawer-open");
  }
  dom.detailsToggle?.setAttribute("aria-expanded", String(open));
}

function toggleDetails() {
  setDetailsOpen(!detailsIsOpen());
}

function closeDetailsDrawer() {
  if (!dom.app) return;
  if (window.innerWidth <= 1280 && dom.app.classList.contains("details-open")) {
    setDetailsOpen(false);
  }
}

function syncDetailsForViewport() {
  if (!dom.app) return;
  if (window.innerWidth > 1280) {
    dom.app.classList.remove("details-open");
    document.body.classList.remove("drawer-open");
    dom.detailsToggle?.setAttribute("aria-expanded", String(!dom.app.classList.contains("details-hidden")));
  } else {
    dom.app.classList.remove("details-hidden");
    if (!dom.app.classList.contains("details-open")) document.body.classList.remove("drawer-open");
    dom.detailsToggle?.setAttribute("aria-expanded", String(dom.app.classList.contains("details-open")));
  }
}

/* ------------------------------------------------------------
   Supabase 1-to-1 chat persistence & realtime
   ------------------------------------------------------------ */
const CHAT_MEDIA_BUCKET = "chat-media";
const signedImageUrlCache = new Map();
let userSearchResults = [];
let userSearchLoading = false;
let userSearchError = "";
let userSearchTimer = null;
let userSearchSeq = 0;
let realtimeChannel = null;

function isMissingChatTables(error) {
  const text = `${error?.code || ""} ${error?.message || ""} ${error?.details || ""}`.toLowerCase();
  return (
    text.includes("42p01") ||
    text.includes("pgrst205") ||
    text.includes("pgrst202") ||
    text.includes("could not find the table") ||
    text.includes("could not find the function") ||
    (text.includes("relation") && text.includes("does not exist"))
  );
}

function extensionForImageFile(file) {
  const map = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
  };
  if (map[file?.type]) return map[file.type];
  const match = String(file?.name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return match ? match[1] : "png";
}

async function resolveSignedImageUrls(paths = []) {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  const missing = uniquePaths.filter((path) => !signedImageUrlCache.has(path));

  if (missing.length && supabase) {
    try {
      const { data, error } = await supabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .createSignedUrls(missing, 3600);
      if (!error && Array.isArray(data)) {
        data.forEach((entry) => {
          if (entry?.path && entry?.signedUrl) {
            signedImageUrlCache.set(entry.path, entry.signedUrl);
          }
        });
      }
    } catch (error) {
      console.warn("[Chatly] Failed to sign image URLs:", error);
    }
  }

  return signedImageUrlCache;
}

async function resolveSignedImageUrl(path) {
  if (!path) return "";
  if (signedImageUrlCache.has(path)) return signedImageUrlCache.get(path);
  if (!supabase) return "";

  try {
    const { data, error } = await supabase.storage
      .from(CHAT_MEDIA_BUCKET)
      .createSignedUrl(path, 3600);
    if (!error && data?.signedUrl) {
      signedImageUrlCache.set(path, data.signedUrl);
      return data.signedUrl;
    }
  } catch (error) {
    console.warn("[Chatly] Failed to sign image URL:", error);
  }
  return "";
}

function summarizeReactions(reactionItems = []) {
  const grouped = new Map();
  reactionItems.forEach((item) => {
    if (!item?.emoji) return;
    let entry = grouped.get(item.emoji);
    if (!entry) {
      entry = { emoji: item.emoji, count: 0, mine: false };
      grouped.set(item.emoji, entry);
    }
    entry.count += 1;
    if (item.userId === state.authUserId) entry.mine = true;
  });
  return Array.from(grouped.values());
}

function syncConversationMedia(conversation) {
  if (!conversation) return;
  const messages = state.messages[conversation.id] || [];
  conversation.media = messages
    .map((message) => message.image)
    .filter(Boolean)
    .reverse();
}

function findMessageByIdAnywhere(messageId) {
  if (!messageId) return null;
  for (const [conversationId, list] of Object.entries(state.messages)) {
    const message = list.find((item) => item.id === messageId);
    if (message) return { conversationId, message };
  }
  return null;
}

function mapConversationRow(convRow, otherProfile = null) {
  const otherUserId =
    otherProfile?.id || (convRow.user1_id === state.authUserId ? convRow.user2_id : convRow.user1_id);
  const username = normalizeUsername(otherProfile?.username || "") || "user";
  const displayName = String(otherProfile?.full_name || "").trim() || `@${username}`;

  return {
    id: convRow.id,
    otherUserId,
    name: displayName,
    type: "direct",
    initials: getInitials(displayName),
    tone: toneFor(username || otherUserId || convRow.id),
    online: false,
    lastSeen: `@${username}`,
    pinned: false,
    muted: false,
    unread: 0,
    handle: `@${username}`,
    role: otherProfile?.role || "",
    company: otherProfile?.company || "",
    email: "",
    phone: "",
    location: otherProfile?.location || "",
    timezone: otherProfile?.timezone || "",
    bio: otherProfile?.bio || "",
    media: [],
    files: [],
    participants: [],
    updatedAt: new Date(convRow.updated_at || convRow.created_at || Date.now()).getTime(),
  };
}

function mapMessageRow(row, reactionItems = [], signedImageUrl = "") {
  const created = row.created_at ? new Date(row.created_at) : new Date();
  const image = signedImageUrl || (row.image_path ? signedImageUrlCache.get(row.image_path) || "" : "");
  return {
    id: row.id,
    from: row.sender_id === state.authUserId ? "me" : "them",
    senderId: row.sender_id,
    text: row.body || "",
    imagePath: row.image_path || "",
    image,
    createdAt: row.created_at,
    time: formatClock(created),
    date: formatMessageDate(created),
    replyTo: null,
    reactionItems,
    reactions: summarizeReactions(reactionItems),
  };
}

function appendMessageIfNew(conversationId, messageObj) {
  if (!state.messages[conversationId]) state.messages[conversationId] = [];
  const list = state.messages[conversationId];
  if (list.some((item) => item.id === messageObj.id)) return false;
  list.push(messageObj);
  return true;
}

async function hydrateMessageRows(msgRows = []) {
  if (!msgRows.length) return [];

  const msgIds = msgRows.map((row) => row.id);
  const imagePaths = msgRows.map((row) => row.image_path).filter(Boolean);

  const [reactionsResult] = await Promise.all([
    supabase
      .from("message_reactions")
      .select("id, message_id, user_id, emoji")
      .in("message_id", msgIds),
    resolveSignedImageUrls(imagePaths),
  ]);

  if (reactionsResult.error && !isMissingChatTables(reactionsResult.error)) {
    throw reactionsResult.error;
  }

  const reactionsByMsg = new Map();
  (reactionsResult.data || []).forEach((reaction) => {
    if (!reactionsByMsg.has(reaction.message_id)) reactionsByMsg.set(reaction.message_id, []);
    reactionsByMsg.get(reaction.message_id).push({
      id: reaction.id,
      userId: reaction.user_id,
      emoji: reaction.emoji,
    });
  });

  return msgRows.map((row) =>
    mapMessageRow(
      row,
      reactionsByMsg.get(row.id) || [],
      row.image_path ? signedImageUrlCache.get(row.image_path) || "" : ""
    )
  );
}

async function fetchMessagesForConversation(conversationId) {
  if (!supabase || !conversationId) return [];
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, body, image_path, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return hydrateMessageRows(data || []);
}

async function loadConversationsAndMessages(userId) {
  if (!supabase || !userId) return;

  const { data: convRows, error: convError } = await supabase
    .from("conversations")
    .select("id, user1_id, user2_id, created_at, updated_at")
    .order("updated_at", { ascending: false });

  if (convError) throw convError;
  if (activeSessionUserId !== userId) return;

  const rows = convRows || [];
  if (!rows.length) {
    state.conversations = [];
    state.messages = {};
    state.activeId = null;
    return;
  }

  const otherIds = Array.from(
    new Set(rows.map((row) => (row.user1_id === userId ? row.user2_id : row.user1_id)).filter(Boolean))
  );

  let profilesById = new Map();
  if (otherIds.length) {
    const { data: profileRows, error: profileError } = await supabase
      .from("profiles")
      .select("id, username, full_name, bio, role, company, location, timezone")
      .in("id", otherIds);

    if (profileError) throw profileError;
    if (activeSessionUserId !== userId) return;
    profilesById = new Map((profileRows || []).map((profile) => [profile.id, profile]));
  }

  const convIds = rows.map((row) => row.id);
  const { data: msgRows, error: msgError } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_id, body, image_path, created_at")
    .in("conversation_id", convIds)
    .order("created_at", { ascending: true });

  if (msgError) throw msgError;
  if (activeSessionUserId !== userId) return;

  const hydratedMessages = await hydrateMessageRows(msgRows || []);
  if (activeSessionUserId !== userId) return;

  const messagesByConv = {};
  convIds.forEach((id) => {
    messagesByConv[id] = [];
  });
  (msgRows || []).forEach((row, index) => {
    if (!messagesByConv[row.conversation_id]) messagesByConv[row.conversation_id] = [];
    messagesByConv[row.conversation_id].push(hydratedMessages[index]);
  });

  state.messages = messagesByConv;
  state.conversations = rows.map((row) => {
    const otherId = row.user1_id === userId ? row.user2_id : row.user1_id;
    const conv = mapConversationRow(row, profilesById.get(otherId) || null);
    syncConversationMedia(conv);
    return conv;
  });
  if (!getConversation(state.activeId)) state.activeId = null;
}

async function ensureConversationLoaded(conversationId) {
  const existing = getConversation(conversationId);
  if (existing) return existing;
  if (!supabase || !state.authUserId || !conversationId) return null;

  const { data: convRow, error: convError } = await supabase
    .from("conversations")
    .select("id, user1_id, user2_id, created_at, updated_at")
    .eq("id", conversationId)
    .maybeSingle();

  if (convError || !convRow) return null;

  const otherId = convRow.user1_id === state.authUserId ? convRow.user2_id : convRow.user1_id;
  const { data: otherProfile } = await supabase
    .from("profiles")
    .select("id, username, full_name, bio, role, company, location, timezone")
    .eq("id", otherId)
    .maybeSingle();

  const again = getConversation(conversationId);
  if (again) return again;

  const conversation = mapConversationRow(convRow, otherProfile || null);
  const messages = await fetchMessagesForConversation(conversationId);

  if (getConversation(conversationId)) return getConversation(conversationId);
  state.conversations.unshift(conversation);
  state.messages[conversationId] = messages;
  syncConversationMedia(conversation);
  renderConversations();
  renderProfileStats();
  return conversation;
}

function unsubscribeRealtime() {
  if (realtimeChannel && supabase) {
    void supabase.removeChannel(realtimeChannel);
  }
  realtimeChannel = null;
}

async function handleRealtimeMessageInsert(payload) {
  const row = payload?.new;
  if (!row?.id || !row?.conversation_id || !state.authUserId) return;

  let conversation = getConversation(row.conversation_id);
  if (!conversation) {
    try {
      conversation = await ensureConversationLoaded(row.conversation_id);
    } catch (error) {
      console.warn("[Chatly] Failed to load incoming conversation:", error);
      return;
    }
  }
  if (!conversation) return;

  const signedUrl = row.image_path ? await resolveSignedImageUrl(row.image_path) : "";
  const added = appendMessageIfNew(row.conversation_id, mapMessageRow(row, [], signedUrl));
  if (row.image_path) syncConversationMedia(conversation);

  const msgTime = new Date(row.created_at || Date.now()).getTime();
  conversation.updatedAt = Math.max(conversation.updatedAt || 0, msgTime);

  if (state.activeId === row.conversation_id) {
    conversation.unread = 0;
    if (added) {
      renderMessages({ scrollToBottom: true });
      if (row.image_path) renderDetails();
    }
  } else if (added && row.sender_id !== state.authUserId) {
    conversation.unread = (conversation.unread || 0) + 1;
  }

  renderConversations();
  renderProfileStats();
}

async function handleRealtimeConversationInsert(payload) {
  const row = payload?.new;
  if (!row?.id || !state.authUserId) return;
  if (row.user1_id !== state.authUserId && row.user2_id !== state.authUserId) return;

  try {
    await ensureConversationLoaded(row.id);
  } catch (error) {
    console.warn("[Chatly] Failed to sync new conversation:", error);
  }
}

function handleRealtimeReactionChange(payload) {
  if (!state.authUserId) return;
  const eventType = payload?.eventType;

  if (eventType === "INSERT" || eventType === "UPDATE") {
    const row = payload?.new;
    if (!row?.message_id || !row?.user_id || !row?.emoji) return;

    const found = findMessageByIdAnywhere(row.message_id);
    if (!found) return;

    const { conversationId, message } = found;
    const items = [...(message.reactionItems || [])].filter(
      (item) => item.userId !== row.user_id && item.id !== row.id
    );
    items.push({ id: row.id, userId: row.user_id, emoji: row.emoji });
    message.reactionItems = items;
    message.reactions = summarizeReactions(items);

    if (state.activeId === conversationId) renderMessages();
    return;
  }

  if (eventType === "DELETE") {
    const oldRow = payload?.old;
    if (!oldRow) return;

    let found = oldRow.message_id ? findMessageByIdAnywhere(oldRow.message_id) : null;
    if (!found && oldRow.id) {
      for (const [conversationId, list] of Object.entries(state.messages)) {
        const message = list.find((item) => (item.reactionItems || []).some((r) => r.id === oldRow.id));
        if (message) {
          found = { conversationId, message };
          break;
        }
      }
    }
    if (!found) return;

    const { conversationId, message } = found;
    const items = (message.reactionItems || []).filter((item) => {
      if (oldRow.id && item.id === oldRow.id) return false;
      if (oldRow.user_id && item.userId === oldRow.user_id) return false;
      return true;
    });
    message.reactionItems = items;
    message.reactions = summarizeReactions(items);

    if (state.activeId === conversationId) renderMessages();
  }
}

function subscribeToRealtime(userId) {
  unsubscribeRealtime();
  if (!supabase || !userId) return;

  realtimeChannel = supabase
    .channel(`chatly-user-${userId}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages" },
      (payload) => {
        void handleRealtimeMessageInsert(payload);
      }
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "conversations" },
      (payload) => {
        void handleRealtimeConversationInsert(payload);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "message_reactions" },
      (payload) => {
        handleRealtimeReactionChange(payload);
      }
    )
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR") {
        console.warn("[Chatly] Realtime subscription error. Verify Realtime is enabled in supabase/schema.sql.");
      }
    });
}

/* ------------------------------------------------------------
   New message modal (search users by username)
   ------------------------------------------------------------ */
function renderContactPicker(query = "") {
  if (!dom.newChatList) return;
  const trimmed = query.trim();

  if (!trimmed) {
    const conversations = sortedConversations();
    if (!conversations.length) {
      dom.newChatList.innerHTML = `
        <div class="contact-picker__empty contact-picker__empty--rich">
          <span class="contact-picker__empty-icon">${icon("search")}</span>
          <strong>Find people on Chatly</strong>
          <p>Search by username above to open a private 1-to-1 chat.</p>
        </div>
      `;
      return;
    }

    dom.newChatList.innerHTML = `
      <span class="contact-picker__label">Recent chats</span>
      ${conversations
        .map(
          (conversation) => `
            <button class="contact-item" type="button" data-pick-conversation="${conversation.id}">
              ${avatarMarkup({
                initials: conversation.initials,
                tone: conversation.tone,
                online: conversation.online,
              })}
              <span class="contact-item__meta">
                <strong>${escapeHtml(conversation.name)}</strong>
                <span>${escapeHtml(conversation.handle || conversation.lastSeen || "Private chat")}</span>
              </span>
              <span class="contact-item__action">${icon("arrow-right")}</span>
            </button>
          `
        )
        .join("")}
    `;
    return;
  }

  if (userSearchLoading) {
    dom.newChatList.innerHTML = `
      <div class="contact-picker__empty">
        <strong>Searching users…</strong>
        <p>Looking up @${escapeHtml(normalizeUsername(trimmed) || trimmed)}.</p>
      </div>
    `;
    return;
  }

  if (userSearchError) {
    dom.newChatList.innerHTML = `
      <div class="contact-picker__empty">
        <strong>Search unavailable</strong>
        <p>${escapeHtml(userSearchError)}</p>
      </div>
    `;
    return;
  }

  if (!userSearchResults.length) {
    dom.newChatList.innerHTML = `
      <div class="contact-picker__empty">
        <strong>No users found</strong>
        <p>No account matched "${escapeHtml(trimmed)}".</p>
      </div>
    `;
    return;
  }

  dom.newChatList.innerHTML = `
    <span class="contact-picker__label">Users on Chatly</span>
    ${userSearchResults
      .map((user) => {
        const displayName = String(user.full_name || "").trim() || `@${user.username}`;
        const subtitle = [
          `@${user.username}`,
          [user.role, user.company].filter(Boolean).join(" · "),
        ]
          .filter(Boolean)
          .join(" · ");

        return `
          <button class="contact-item" type="button" data-pick-user="${escapeHtml(user.id)}">
            ${avatarMarkup({
              initials: getInitials(displayName),
              tone: toneFor(user.username || user.id),
            })}
            <span class="contact-item__meta">
              <strong>${escapeHtml(displayName)}</strong>
              <span>${escapeHtml(subtitle)}</span>
            </span>
            <span class="contact-item__action">${icon("arrow-right")}</span>
          </button>
        `;
      })
      .join("")}
  `;
}

function scheduleUserSearch(query = "") {
  window.clearTimeout(userSearchTimer);
  const clean = normalizeUsername(query);

  if (!clean) {
    userSearchSeq += 1;
    userSearchLoading = false;
    userSearchError = "";
    userSearchResults = [];
    renderContactPicker("");
    return;
  }

  if (!supabase || !state.authUserId) {
    userSearchLoading = false;
    userSearchError = "Sign in to search users.";
    userSearchResults = [];
    renderContactPicker(query);
    return;
  }

  userSearchLoading = true;
  userSearchError = "";
  renderContactPicker(query);

  const seq = ++userSearchSeq;
  userSearchTimer = window.setTimeout(async () => {
    try {
      const { data, error } = await supabase.rpc("search_users", {
        search_query: clean,
        max_results: 12,
      });

      if (seq !== userSearchSeq) return;
      if (error) throw error;

      userSearchResults = Array.isArray(data) ? data : [];
      userSearchError = "";
    } catch (error) {
      if (seq !== userSearchSeq) return;
      userSearchResults = [];
      userSearchError = isMissingChatTables(error)
        ? "Run the updated supabase/schema.sql in the Supabase SQL Editor."
        : authErrorMessage(error);
    } finally {
      if (seq === userSearchSeq) {
        userSearchLoading = false;
        renderContactPicker(dom.newChatSearch?.value || query);
      }
    }
  }, 180);
}

async function openDirectChatWithUser(profile) {
  if (!profile?.id) return null;

  const existing = state.conversations.find((conversation) => conversation.otherUserId === profile.id);
  if (existing) {
    closeNewChatModal();
    openConversation(existing.id);
    return existing;
  }

  if (!supabase || !state.authUserId) {
    showToast("Sign in to start a conversation.", "alert-circle", "danger");
    return null;
  }

  try {
    const { data: conversationId, error } = await supabase.rpc("open_direct_conversation", {
      other_user_id: profile.id,
    });
    if (error) throw error;
    if (!conversationId) throw new Error("Conversation could not be opened.");

    let conversation = getConversation(conversationId);
    if (!conversation) {
      const nowIso = new Date().toISOString();
      conversation = mapConversationRow(
        {
          id: conversationId,
          user1_id: state.authUserId < profile.id ? state.authUserId : profile.id,
          user2_id: state.authUserId < profile.id ? profile.id : state.authUserId,
          created_at: nowIso,
          updated_at: nowIso,
        },
        profile
      );
      const messages = await fetchMessagesForConversation(conversationId);
      if (!getConversation(conversationId)) {
        state.conversations.unshift(conversation);
        state.messages[conversationId] = messages;
      } else {
        conversation = getConversation(conversationId);
      }
    }

    closeNewChatModal();
    renderConversations();
    renderProfileStats();
    openConversation(conversation.id);
    return conversation;
  } catch (error) {
    showToast(
      isMissingChatTables(error)
        ? "Run the updated supabase/schema.sql in the Supabase SQL Editor."
        : authErrorMessage(error),
      "alert-circle",
      "danger"
    );
    return null;
  }
}

function openNewChatModal() {
  if (!dom.newChatModal) return;
  closeAllPopovers();
  window.clearTimeout(userSearchTimer);
  userSearchSeq += 1;
  userSearchResults = [];
  userSearchLoading = false;
  userSearchError = "";
  dom.newChatSearch.value = "";
  renderContactPicker("");
  dom.newChatModal.hidden = false;
  requestAnimationFrame(() => dom.newChatSearch.focus({ preventScroll: true }));
}

function closeNewChatModal() {
  window.clearTimeout(userSearchTimer);
  if (dom.newChatModal) dom.newChatModal.hidden = true;
}

/* ------------------------------------------------------------
   Lightbox
   ------------------------------------------------------------ */
function openLightbox(src, caption = "") {
  if (!dom.lightbox) return;
  dom.lightboxImage.src = src;
  dom.lightboxImage.alt = caption || "Shared image";
  dom.lightboxCaption.textContent = caption;
  dom.lightboxCaption.hidden = !caption;
  dom.lightbox.hidden = false;
}

function closeLightbox() {
  dom.lightbox.hidden = true;
  dom.lightboxImage.src = "";
}

/* ------------------------------------------------------------
   Composer, replies & attachments
   ------------------------------------------------------------ */
function autosizeComposer() {
  if (!dom.messageInput) return;
  dom.messageInput.style.height = "auto";
  const nextHeight = Math.min(dom.messageInput.scrollHeight, 142);
  dom.messageInput.style.height = `${Math.max(nextHeight, 39)}px`;
}

function renderPendingImages() {
  if (!dom.composerAttachments) return;
  dom.composerAttachments.hidden = state.pendingImages.length === 0;
  dom.composerAttachments.innerHTML = state.pendingImages
    .map(
      (image, index) => `
        <figure class="attachment">
          <img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" />
          <button class="attachment__remove" type="button" data-remove-attachment="${index}" aria-label="Remove ${escapeHtml(image.name)}">
            ${icon("x")}
          </button>
          <figcaption class="attachment__name">${escapeHtml(image.name)}</figcaption>
        </figure>
      `
    )
    .join("");
}

function updateComposerState() {
  if (!dom.sendBtn || !dom.messageInput) return;
  const hasConversation = Boolean(getConversation());
  const hasText = dom.messageInput.value.trim().length > 0;
  dom.messageInput.disabled = !hasConversation;
  dom.sendBtn.disabled = !hasConversation || (!hasText && state.pendingImages.length === 0);
  if (dom.attachBtn) dom.attachBtn.disabled = !hasConversation;
  if (dom.emojiBtn) dom.emojiBtn.disabled = !hasConversation;

  if (state.replyTo) {
    dom.composerReply.hidden = false;
    dom.replyName.textContent = state.replyTo.name;
    dom.replySnippet.textContent = truncate(state.replyTo.text, 110);
  } else {
    dom.composerReply.hidden = true;
  }

  autosizeComposer();
}

function clearPendingImages() {
  state.pendingImages = [];
  renderPendingImages();
}

function removePendingImage(index) {
  state.pendingImages.splice(index, 1);
  renderPendingImages();
  updateComposerState();
}

function setReplyTo(messageId) {
  const conversation = getConversation();
  if (!conversation) return;
  const message = findMessage(messageId);
  if (!message) return;

  const author = messageAuthor(conversation, message);
  state.replyTo = {
    id: message.id,
    name: message.from === "me" ? state.user.name : author.name,
    text: message.text || (message.image ? "Photo" : "Message"),
  };
  updateComposerState();
  dom.messageInput?.focus({ preventScroll: true });
  closeAllPopovers();
}

function cancelReply() {
  state.replyTo = null;
  updateComposerState();
  dom.messageInput?.focus({ preventScroll: true });
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function handleImageFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const available = 4 - state.pendingImages.length;
  if (available <= 0) {
    showToast("You can attach up to 4 images at once.", "image");
    return;
  }

  let rejected = false;
  const selected = files.slice(0, available);
  if (files.length > available) {
    showToast(`Only ${available} more image${available === 1 ? "" : "s"} can be added.`, "image");
  }

  for (const file of selected) {
    if (!file.type.startsWith("image/")) {
      rejected = true;
      continue;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast(`${file.name} is larger than 8 MB.`, "alert-circle", "danger");
      rejected = true;
      continue;
    }
    try {
      const dataUrl = await readFileAsDataURL(file);
      state.pendingImages.push({ name: file.name, dataUrl, file });
    } catch (error) {
      rejected = true;
    }
  }

  if (rejected) showToast("Some files were skipped — images only, up to 8 MB.", "alert-circle");
  renderPendingImages();
  updateComposerState();
  dom.messageInput?.focus({ preventScroll: true });
}

function playSendSound() {
  if (!state.settings.sounds) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(640, context.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(920, context.currentTime + 0.09);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.035, context.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.16);

    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.18);
    window.setTimeout(() => context.close().catch(() => {}), 420);
  } catch (error) {
    /* Audio is a nice-to-have — ignore unsupported browsers. */
  }
}

async function sendMessage() {
  const conversation = getConversation();
  if (!conversation || !supabase || !state.authUserId) return;

  const text = dom.messageInput.value.trim();
  const images = [...state.pendingImages];
  if (!text && images.length === 0) return;

  dom.messageInput.value = "";
  state.replyTo = null;
  clearPendingImages();
  updateComposerState();
  dom.messageInput.focus({ preventScroll: true });

  let sentAny = false;

  try {
    if (images.length) {
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index];
        const caption = index === 0 ? text : "";
        const ext = extensionForImageFile(image.file);
        const objectPath = `${conversation.id}/${state.authUserId}/${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.${ext}`;

        const { error: uploadError } = await supabase.storage
          .from(CHAT_MEDIA_BUCKET)
          .upload(objectPath, image.file, {
            contentType: image.file?.type || "image/png",
            upsert: false,
          });

        if (uploadError) throw uploadError;

        const signedUrl = (await resolveSignedImageUrl(objectPath)) || image.dataUrl;
        if (signedUrl) signedImageUrlCache.set(objectPath, signedUrl);

        const { data, error } = await supabase
          .from("messages")
          .insert({
            conversation_id: conversation.id,
            sender_id: state.authUserId,
            body: caption,
            image_path: objectPath,
          })
          .select("id, conversation_id, sender_id, body, image_path, created_at")
          .single();

        if (error) throw error;

        appendMessageIfNew(conversation.id, mapMessageRow(data, [], signedUrl));
        syncConversationMedia(conversation);
        conversation.updatedAt = Math.max(
          conversation.updatedAt || 0,
          new Date(data.created_at || Date.now()).getTime()
        );
        sentAny = true;
      }
    } else {
      const { data, error } = await supabase
        .from("messages")
        .insert({
          conversation_id: conversation.id,
          sender_id: state.authUserId,
          body: text,
        })
        .select("id, conversation_id, sender_id, body, image_path, created_at")
        .single();

      if (error) throw error;

      appendMessageIfNew(conversation.id, mapMessageRow(data));
      conversation.updatedAt = new Date(data.created_at || Date.now()).getTime();
      sentAny = true;
    }

    conversation.unread = 0;
    renderMessages({ scrollToBottom: true });
    renderConversations();
    renderProfileStats();
    setHeader(conversation);
    renderDetails();
    playSendSound();

    if (window.innerWidth <= 820) {
      state.mobileView = "chat";
      syncMobileLayout();
    }
  } catch (error) {
    if (!sentAny && !dom.messageInput.value && text) {
      dom.messageInput.value = text;
    }
    if (!sentAny && images.length && !state.pendingImages.length) {
      state.pendingImages = images;
      renderPendingImages();
    }
    updateComposerState();
    if (sentAny) {
      renderMessages({ scrollToBottom: true });
      renderConversations();
      renderProfileStats();
      renderDetails();
    }
    showToast(
      isMissingChatTables(error)
        ? "Run the updated supabase/schema.sql in the Supabase SQL Editor."
        : authErrorMessage(error),
      "alert-circle",
      "danger"
    );
  }
}

/* ------------------------------------------------------------
   Emoji picker
   ------------------------------------------------------------ */
function renderEmojiGrid() {
  if (!dom.emojiGrid) return;
  dom.emojiGrid.innerHTML = EMOJIS.map(
    (emoji) => `<button type="button" data-insert-emoji="${emoji}" aria-label="Insert ${emoji}">${emoji}</button>`
  ).join("");
}

function renderReactionOptions() {
  if (!dom.reactionOptions) return;
  dom.reactionOptions.innerHTML = REACTION_EMOJIS.map(
    (emoji) => `<button type="button" data-reaction-emoji="${emoji}" aria-label="React with ${emoji}">${emoji}</button>`
  ).join("");
}

function toggleEmojiPicker(forceOpen) {
  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : dom.emojiPicker.hidden;
  const pickerWasOpen = !dom.emojiPicker.hidden;
  closeAllPopovers();
  if (shouldOpen) {
    dom.emojiPicker.hidden = false;
    dom.emojiBtn.setAttribute("aria-expanded", "true");
    if (!pickerWasOpen) {
      /* Keep focus in the textarea so typing isn't interrupted. */
      dom.messageInput.focus({ preventScroll: true });
    }
  }
}

function insertEmoji(emoji) {
  const input = dom.messageInput;
  if (!input) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = `${input.value.slice(0, start)}${emoji}${input.value.slice(end)}`;
  const cursor = start + emoji.length;
  input.setSelectionRange(cursor, cursor);
  input.focus({ preventScroll: true });
  updateComposerState();
}

/* ------------------------------------------------------------
   Popovers & message menus
   ------------------------------------------------------------ */
function closeAllPopovers() {
  [dom.userMenu, dom.chatMenu, dom.messageMenu, dom.reactionPicker, dom.emojiPicker].forEach((element) => {
    if (element) element.hidden = true;
  });
  dom.userMenuBtn?.setAttribute("aria-expanded", "false");
  dom.chatMenuBtn?.setAttribute("aria-expanded", "false");
  dom.emojiBtn?.setAttribute("aria-expanded", "false");
  state.messageMenuId = null;
  state.reactionMenuId = null;
}

function positionPopover(element, anchor) {
  if (!element || !anchor) return;
  element.hidden = false;
  element.style.visibility = "hidden";
  element.style.left = "0px";
  element.style.top = "0px";

  const rect = element.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  let left = anchorRect.right - rect.width;
  let top = anchorRect.top - rect.height - 8;

  if (top < 10) top = anchorRect.bottom + 8;
  left = Math.max(10, Math.min(left, window.innerWidth - rect.width - 10));
  top = Math.max(10, Math.min(top, window.innerHeight - rect.height - 10));

  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
  element.style.visibility = "";
}

function toggleUserMenu() {
  const shouldOpen = dom.userMenu.hidden;
  closeAllPopovers();
  if (shouldOpen) {
    dom.userMenu.hidden = false;
    dom.userMenuBtn.setAttribute("aria-expanded", "true");
  }
}

function toggleChatMenu() {
  const shouldOpen = dom.chatMenu.hidden;
  closeAllPopovers();
  if (shouldOpen) {
    dom.chatMenu.hidden = false;
    dom.chatMenuBtn.setAttribute("aria-expanded", "true");
  }
}

function openMessageMenu(anchor, messageId) {
  closeAllPopovers();
  state.messageMenuId = messageId;
  dom.messageMenu.hidden = false;
  positionPopover(dom.messageMenu, anchor);
}

function openReactionPicker(anchor, messageId) {
  closeAllPopovers();
  state.reactionMenuId = messageId;
  dom.reactionPicker.hidden = false;
  positionPopover(dom.reactionPicker, anchor);
}

function findMessage(messageId) {
  const conversation = getConversation();
  if (!conversation) return null;
  return (state.messages[conversation.id] || []).find((message) => message.id === messageId) || null;
}

async function toggleReaction(messageId, emoji) {
  const message = findMessage(messageId);
  if (!message || !emoji) return;
  if (!supabase || !state.authUserId) {
    showToast("Sign in to react to messages.", "alert-circle", "danger");
    closeAllPopovers();
    return;
  }

  const prevItems = [...(message.reactionItems || [])];
  const existingMine = prevItems.find((item) => item.userId === state.authUserId);
  const isRemoving = Boolean(existingMine && existingMine.emoji === emoji);

  const nextItems = prevItems.filter((item) => item.userId !== state.authUserId);
  if (!isRemoving) {
    nextItems.push({
      id: existingMine?.id || `pending-${Date.now()}`,
      userId: state.authUserId,
      emoji,
    });
  }

  message.reactionItems = nextItems;
  message.reactions = summarizeReactions(nextItems);
  renderMessages();
  closeAllPopovers();

  try {
    if (isRemoving) {
      const { error } = await supabase
        .from("message_reactions")
        .delete()
        .eq("message_id", messageId)
        .eq("user_id", state.authUserId);
      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from("message_reactions")
        .upsert(
          {
            message_id: messageId,
            user_id: state.authUserId,
            emoji,
          },
          { onConflict: "message_id,user_id" }
        )
        .select("id, message_id, user_id, emoji")
        .single();

      if (error) throw error;

      if (data?.id) {
        message.reactionItems = (message.reactionItems || []).map((item) =>
          item.userId === state.authUserId ? { id: data.id, userId: data.user_id, emoji: data.emoji } : item
        );
        message.reactions = summarizeReactions(message.reactionItems);
      }
    }
  } catch (error) {
    message.reactionItems = prevItems;
    message.reactions = summarizeReactions(prevItems);
    renderMessages();
    showToast(
      isMissingChatTables(error)
        ? "Run the updated supabase/schema.sql in the Supabase SQL Editor."
        : authErrorMessage(error),
      "alert-circle",
      "danger"
    );
  }
}

function copyTextFallback(text) {
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  document.body.appendChild(helper);
  helper.select();
  try {
    document.execCommand("copy");
  } catch (error) {
    /* Ignore. */
  }
  helper.remove();
}

async function copyMessage(messageId) {
  const message = findMessage(messageId);
  if (!message) return;
  const text = message.text || (message.image ? "Shared image" : "");
  if (!text) return;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      copyTextFallback(text);
    }
    showToast("Message copied to clipboard", "copy");
  } catch (error) {
    copyTextFallback(text);
    showToast("Message copied to clipboard", "copy");
  }
  closeAllPopovers();
}

function deleteMessage(messageId) {
  const conversation = getConversation();
  if (!conversation) return;
  const messages = state.messages[conversation.id] || [];
  const index = messages.findIndex((message) => message.id === messageId);
  if (index === -1) return;

  messages.splice(index, 1);
  renderMessages();
  renderConversations();
  closeAllPopovers();
  showToast("Message deleted from this preview", "trash");
}

function handleMessageAction(action, messageId, button) {
  if (!action || !messageId) return;
  if (action === "reply") {
    setReplyTo(messageId);
  } else if (action === "menu") {
    openMessageMenu(button, messageId);
  } else if (action === "react") {
    openReactionPicker(button, messageId);
  }
}

function handleMessageMenuAction(action) {
  const messageId = state.messageMenuId;
  if (!messageId) return;

  if (action === "reply") {
    setReplyTo(messageId);
  } else if (action === "react") {
    const anchor = dom.chatThread.querySelector(`[data-message-id="${CSS.escape(messageId)}"] .message__bubble`);
    openReactionPicker(anchor, messageId);
  } else if (action === "copy") {
    copyMessage(messageId);
  } else if (action === "delete") {
    deleteMessage(messageId);
  }
}

/* ------------------------------------------------------------
   Mute, details actions & misc interactions
   ------------------------------------------------------------ */
function toggleMute(conversation = getConversation()) {
  if (!conversation) return;
  conversation.muted = !conversation.muted;
  renderConversations();
  renderDetails();
  if (conversation.id === state.activeId) setHeader(conversation);
  showToast(
    conversation.muted
      ? `Muted ${conversation.name} for this preview`
      : `Notifications on for ${conversation.name}`,
    conversation.muted ? "bell-off" : "bell"
  );
}

function handleDetailsAction(action) {
  const conversation = getConversation();
  if (!action || !conversation) return;

  if (action === "message") {
    if (window.innerWidth <= 1280) closeDetailsDrawer();
    dom.messageInput?.focus({ preventScroll: true });
  } else if (action === "call") {
    showToast("Calls aren't connected in this preview.", "phone");
  } else if (action === "members") {
    const count = conversation.participants?.length || 0;
    showToast(`${conversation.name} has ${count} members.`, "users");
  } else if (action === "mute") {
    toggleMute(conversation);
  }
}

function handleChatAction(action) {
  const conversation = getConversation();
  if (!action || !conversation) return;

  if (action === "details") {
    setDetailsOpen(true);
    closeAllPopovers();
  } else if (action === "mute") {
    toggleMute(conversation);
    closeAllPopovers();
  } else if (action === "theme") {
    toggleTheme();
    closeAllPopovers();
  } else if (action === "close") {
    closeAllPopovers();
    closeConversation();
  }
}

function handleSettingToggle(key) {
  if (!(key in state.settings)) return;
  state.settings[key] = !state.settings[key];
  saveSettings();
  syncSettingsUI();

  if (key === "readReceipts") renderMessages();
  if (key === "previews") renderConversations();
  if (key === "showOnline") {
    renderConversations();
    renderDetails();
    if (getConversation()) setHeader(getConversation());
  }
}

function resetPreviewData() {
  Object.values(STORAGE).forEach((key) => safeStore.remove(key));
  showToast("Local preferences cleared. Reloading…", "trash");
  window.setTimeout(() => window.location.reload(), 900);
}

/* ============================================================
   DOM CACHE
   ============================================================ */
function cacheDom() {
  const byId = (id) => document.getElementById(id);
  const ids = {
    toastStack: "toast-stack",
    authScreen: "auth-screen",
    app: "app-screen",
    appScreen: "app-screen",
    loginForm: "login-form",
    registerForm: "register-form",
    loginEmail: "login-email",
    loginPassword: "login-password",
    loginError: "login-error",
    registerName: "register-name",
    registerUsername: "register-username",
    registerEmail: "register-email",
    registerPassword: "register-password",
    registerTerms: "register-terms",
    registerError: "register-error",
    conversationList: "conversation-list",
    conversationSearch: "conversation-search",
    searchClear: "search-clear",
    searchKbd: "search-kbd",
    unreadCount: "unread-count",
    listCount: "list-count",
    listTitle: "list-title",
    listEmpty: "list-empty",
    inboxEmpty: "inbox-empty",
    resetSearch: "reset-search",
    newChatBtn: "new-chat-btn",
    userMenuBtn: "user-menu-btn",
    userMenu: "user-menu",
    sidebarAvatar: "sidebar-avatar",
    sidebarName: "sidebar-name",
    menuAvatar: "menu-avatar",
    menuName: "menu-name",
    menuEmail: "menu-email",
    chatEmpty: "chat-empty",
    chatActive: "chat-active",
    emptyBack: "empty-back",
    emptyListBtn: "empty-list-btn",
    chatScroll: "chat-scroll",
    chatThread: "chat-thread",
    chatAvatar: "chat-avatar",
    chatName: "chat-name",
    chatStatus: "chat-status",
    chatPerson: "chat-person",
    mobileBack: "mobile-back",
    detailsToggle: "details-toggle",
    detailsPanel: "details-panel",
    detailsContent: "details-content",
    detailsClose: "details-close",
    detailsBackdrop: "details-backdrop",
    chatMenuBtn: "chat-menu-btn",
    chatMenu: "chat-menu",
    chatMuteItem: "chat-mute-item",
    composer: "composer",
    composerReply: "composer-reply",
    replyName: "reply-name",
    replySnippet: "reply-snippet",
    replyCancel: "reply-cancel",
    composerAttachments: "composer-attachments",
    emojiBtn: "emoji-btn",
    emojiPicker: "emoji-picker",
    emojiGrid: "emoji-grid",
    attachBtn: "attach-btn",
    imageInput: "image-input",
    messageInput: "message-input",
    sendBtn: "send-btn",
    composerHint: "composer-hint",
    profilePage: "profile-page",
    profileForm: "profile-form",
    profileSaveTop: "profile-save-top",
    profileReset: "profile-reset",
    profileAvatar: "profile-avatar",
    profileName: "profile-name",
    profileHandle: "profile-handle",
    profileRole: "profile-role",
    profileCompany: "profile-company",
    profileRoleLine: "profile-role-line",
    profileBioShort: "profile-bio-short",
    bioCount: "bio-count",
    statMessages: "stat-messages",
    statPhotos: "stat-photos",
    statConversations: "stat-conversations",
    settingsPage: "settings-page",
    settingsUserName: "settings-user-name",
    settingsUserEmail: "settings-user-email",
    settingsAvatar: "settings-avatar",
    resetPreview: "reset-preview",
    newChatModal: "new-chat-modal",
    newChatSearch: "new-chat-search",
    newChatList: "new-chat-list",
    lightbox: "lightbox",
    lightboxImage: "lightbox-image",
    lightboxCaption: "lightbox-caption",
    lightboxClose: "lightbox-close",
    messageMenu: "message-menu",
    reactionPicker: "reaction-picker",
    reactionOptions: "reaction-options",
  };

  Object.entries(ids).forEach(([key, id]) => {
    dom[key] = byId(id);
  });
}

/* ============================================================
   AUTH
   ============================================================ */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_PATTERN = /^[a-z0-9._-]{2,24}$/i;
const PROFILE_COLUMNS =
  "id, username, full_name, bio, role, company, phone, location, timezone, created_at, updated_at";

function isValidEmail(value = "") {
  return EMAIL_PATTERN.test(value.trim());
}

/* Usernames are stored lowercase so "Riyad" and "riyad" cannot
   both be registered. */
function normalizeUsername(value = "") {
  return String(value).trim().replace(/^@+/, "").toLowerCase();
}

function isValidUsername(value = "") {
  return USERNAME_PATTERN.test(normalizeUsername(value));
}

function setFieldError(fieldId, message = "") {
  const input = document.getElementById(fieldId);
  const error = document.querySelector(`[data-error-for="${fieldId}"]`);
  const field = input?.closest(".field");
  const shown = Boolean(message);

  if (input) input.setAttribute("aria-invalid", String(shown));
  if (field) field.classList.toggle("is-invalid", shown);
  if (error) {
    error.textContent = message;
    error.classList.toggle("is-visible", shown);
  }
}

function clearFormErrors(form) {
  if (!form) return;
  $$("[data-error-for]", form).forEach((error) => {
    setFieldError(error.dataset.errorFor, "");
  });
}

function setFormError(form, message = "") {
  const target = form?.querySelector("[data-form-error]");
  if (!target) return;
  target.textContent = message;
  target.hidden = !message;
}

function clearFormError(form) {
  setFormError(form, "");
}

function setAuthBusy(form, busy, label = "") {
  if (!form) return;

  const submit = form.querySelector('button[type="submit"]');
  const labelElement = submit?.querySelector("span");

  Array.from(form.elements).forEach((control) => {
    if (!("disabled" in control)) return;

    if (busy) {
      if (control.dataset.wasDisabled === undefined) {
        control.dataset.wasDisabled = control.disabled ? "1" : "0";
      }
      control.disabled = true;
    } else if (control.dataset.wasDisabled !== undefined) {
      control.disabled = control.dataset.wasDisabled === "1";
      delete control.dataset.wasDisabled;
    }
  });

  if (submit && labelElement) {
    if (busy) {
      submit.dataset.busyLabel = labelElement.textContent;
      labelElement.textContent = label || "Working…";
    } else if (submit.dataset.busyLabel) {
      labelElement.textContent = submit.dataset.busyLabel;
      delete submit.dataset.busyLabel;
    }
  }

  form.classList.toggle("is-busy", busy);
  form.setAttribute("aria-busy", String(busy));
}

function supabaseConfigMessage() {
  return "Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env, then restart the dev server.";
}

function isMissingProfilesTable(error) {
  const text = `${error?.code || ""} ${error?.message || ""} ${error?.details || ""}`.toLowerCase();
  return (
    text.includes("42p01") ||
    text.includes("pgrst205") ||
    text.includes("could not find the table") ||
    (text.includes("relation") && text.includes("does not exist"))
  );
}

function authErrorMessage(error) {
  const raw = String(error?.message || error?.error_description || "").trim();
  const code = String(error?.code || error?.status || "").toLowerCase();

  if (!navigator.onLine || /failed to fetch|networkerror|network request failed/i.test(raw)) {
    return "Can't reach Supabase. Check your connection and restart the dev server.";
  }
  if (/invalid login credentials/i.test(raw)) return "Email or password is incorrect.";
  if (/email not confirmed/i.test(raw)) return "Confirm your email address before signing in.";
  if (/otp_expired|email link is invalid|token has expired/i.test(`${raw} ${code}`)) {
    return "This email confirmation link is invalid or has expired. If you already confirmed your email, try signing in.";
  }
  if (/user already registered|already been registered/i.test(raw)) {
    return "An account with this email already exists. Sign in instead.";
  }
  if (/password should be at least|weak password/i.test(raw)) {
    return "Use a password with at least 6 characters.";
  }
  if (/rate limit|too many requests/i.test(raw)) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (/signups? not allowed/i.test(raw)) {
    return "New sign-ups are currently disabled in Supabase.";
  }
  if (/database error saving new user/i.test(raw)) {
    return "We couldn't create your profile. Run supabase/schema.sql in the Supabase SQL Editor.";
  }
  if (/could not find the function|username_available|pgrst202/i.test(`${raw} ${code}`)) {
    return "Account setup is incomplete. Run supabase/schema.sql in the Supabase SQL Editor.";
  }
  if (isMissingProfilesTable(error)) {
    return "The profiles table is missing. Run supabase/schema.sql in the Supabase SQL Editor.";
  }
  if (code === "23505" || /duplicate key|unique constraint|username is already taken/i.test(raw)) {
    return "That username is already taken.";
  }
  if (code === "404" || /not found/i.test(raw)) {
    return "Supabase project not found. Check VITE_SUPABASE_URL and whether the project is paused.";
  }
  if (/invalid api key|jwt|apikey/i.test(raw)) {
    return "Supabase rejected the public key. Check VITE_SUPABASE_ANON_KEY in .env.";
  }
  return raw || "Something went wrong. Please try again.";
}

let authActionInFlight = false;
let signOutInFlight = false;
let activeSessionUserId = null;
let profileSaveInFlight = false;

function formatAuthUrlError(error, errorCode, errorDescription) {
  const combined = `${error} ${errorCode} ${errorDescription}`;
  if (/otp_expired|expired/i.test(combined)) {
    return "This email confirmation link is invalid or has expired. If you already confirmed your email, try signing in.";
  }
  if (/access_denied|invalid|otp/i.test(combined)) {
    return "This email confirmation link is invalid or has expired. Try signing in or creating your account again.";
  }
  return errorDescription || "Email verification could not be completed. Please try signing in.";
}

function consumeAuthUrlError() {
  const searchParams = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.replace(/^#/, "");
  const hashParams = new URLSearchParams(hashRaw);

  const error = hashParams.get("error") || searchParams.get("error") || "";
  const errorCode = hashParams.get("error_code") || searchParams.get("error_code") || "";
  const errorDescription =
    hashParams.get("error_description") || searchParams.get("error_description") || "";

  if (!error && !errorCode && !errorDescription) return "";

  ["error", "error_code", "error_description"].forEach((key) => {
    searchParams.delete(key);
    hashParams.delete(key);
  });

  const nextSearch = searchParams.toString();
  const nextHash = hashParams.toString();
  const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${nextHash ? `#${nextHash}` : ""}`;
  window.history.replaceState({}, document.title, cleanUrl);

  return formatAuthUrlError(error, errorCode, errorDescription);
}

function profileFromAuthUser(user, row = null) {
  const metadata = user?.user_metadata || {};
  const fallback = identityFromEmail(user?.email || "");
  const handle =
    normalizeUsername(row?.username || metadata.username || fallback.handle || "you") || "you";
  const name =
    String(row?.full_name || metadata.full_name || metadata.name || fallback.name || "You").trim() ||
    "You";

  return createUser({
    name,
    handle,
    email: user?.email || "",
    phone: row?.phone || "",
    role: row?.role || "",
    company: row?.company || "",
    location: row?.location || "",
    timezone: row?.timezone || "",
    bio: row?.bio || "",
    tone: toneFor(handle || user?.email || name),
  });
}

async function fetchProfileRow(userId) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

async function upsertProfileRow(userId, profile) {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase.from("profiles").upsert(
    {
      id: userId,
      username: profile.handle,
      full_name: profile.name,
      bio: profile.bio || "",
      role: profile.role || "",
      company: profile.company || "",
      phone: profile.phone || "",
      location: profile.location || "",
      timezone: profile.timezone || "",
    },
    { onConflict: "id" }
  );

  if (error) throw error;
}

async function usernameIsAvailable(username, excludeUserId = null) {
  if (!supabase) throw new Error("Supabase is not configured.");

  /* The SQL helper checks the case-insensitive unique index without
     exposing profile rows to unauthenticated visitors. */
  const { data, error } = await supabase.rpc("username_available", {
    candidate: username,
    exclude_id: excludeUserId,
  });

  if (error) throw error;
  return data === true;
}

function setAuthMode(mode, { focus = true } = {}) {
  const register = mode === "register";
  if (dom.loginForm) dom.loginForm.hidden = register;
  if (dom.registerForm) dom.registerForm.hidden = !register;

  setAuthBusy(dom.loginForm, false);
  setAuthBusy(dom.registerForm, false);
  clearFormErrors(dom.loginForm);
  clearFormErrors(dom.registerForm);
  clearFormError(dom.loginForm);
  clearFormError(dom.registerForm);

  if (focus) {
    const target = register ? dom.registerName : dom.loginEmail;
    requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  }
}

function startSession({ message = "" } = {}) {
  if (!dom.authScreen || !dom.appScreen) return;

  closeNewChatModal();
  closeLightbox();
  closeAllPopovers();
  clearFormErrors(dom.loginForm);
  clearFormErrors(dom.registerForm);
  clearFormError(dom.loginForm);
  clearFormError(dom.registerForm);

  dom.authScreen.hidden = true;
  dom.appScreen.hidden = false;

  state.mobileView = window.innerWidth <= 820 ? "list" : "chat";
  if (!getConversation(state.activeId)) state.activeId = null;

  syncUserUI();
  syncSettingsUI();
  updateFilterTabs();
  syncDetailsForViewport();
  syncMobileLayout();
  renderConversations();
  renderChat({ scrollToBottom: true });
  renderDetails();
  updateComposerState();

  if (message) showToast(message, "shield", "success");

  if (state.activeId && window.innerWidth > 820) {
    requestAnimationFrame(() => dom.messageInput?.focus({ preventScroll: true }));
  }
}

/* Show the welcome screen and clear all user-specific in-memory state.
   Supabase handles the actual session removal. */
function resetToAuth({ message = "" } = {}) {
  if (!dom.authScreen || !dom.appScreen) return;

  unsubscribeRealtime();
  signedImageUrlCache.clear();
  window.clearTimeout(userSearchTimer);
  userSearchSeq += 1;
  userSearchResults = [];
  userSearchLoading = false;
  userSearchError = "";

  closePages();
  closeAllPopovers();
  closeNewChatModal();
  closeLightbox();
  closeDetailsDrawer();

  state.replyTo = null;
  state.activeId = null;
  state.mobileView = "list";
  state.filter = "all";
  state.query = "";
  state.messageMenuId = null;
  state.reactionMenuId = null;
  state.conversations = [];
  state.messages = {};
  state.user = createUser();
  state.authUserId = null;
  activeSessionUserId = null;

  safeStore.remove(STORAGE.user);
  clearPendingImages();
  if (dom.messageInput) {
    dom.messageInput.value = "";
    autosizeComposer();
  }

  dom.registerForm?.reset();
  dom.loginForm?.reset();
  dom.appScreen.hidden = true;
  dom.authScreen.hidden = false;
  document.title = "Chatly — Conversations, elevated";

  setAuthMode("login", { focus: false });
  syncUserUI();
  updateFilterTabs();
  renderConversations();
  renderChat();
  renderDetails();
  updateComposerState();
  syncMobileLayout();
  requestAnimationFrame(() => dom.loginEmail?.focus({ preventScroll: true }));

  if (message) showToast(message, "logout");
}

async function signOut() {
  signOutInFlight = true;
  try {
    if (supabase) {
      try {
        const { error } = await supabase.auth.signOut();
        if (error) await supabase.auth.signOut({ scope: "local" });
      } catch (error) {
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch (localError) {
          console.warn("[Chatly] Sign-out cleanup failed:", localError);
        }
      }
    }

    resetToAuth({ message: "Signed out" });
  } finally {
    signOutInFlight = false;
  }
}

async function applySession(session, { message = "" } = {}) {
  const user = session?.user;
  if (!user) {
    resetToAuth();
    return;
  }

  activeSessionUserId = user.id;
  state.authUserId = user.id;
  let profile = profileFromAuthUser(user);
  let profileIssue = null;

  try {
    const row = await fetchProfileRow(user.id);
    if (activeSessionUserId !== user.id) return;
    if (row) profile = profileFromAuthUser(user, row);
  } catch (error) {
    if (activeSessionUserId !== user.id) return;
    profileIssue = error;
    console.warn("[Chatly] Could not load profile:", error);
  }

  if (activeSessionUserId !== user.id) return;
  state.user = profile;

  let chatLoadIssue = null;
  try {
    await loadConversationsAndMessages(user.id);
  } catch (error) {
    if (activeSessionUserId !== user.id) return;
    chatLoadIssue = error;
    console.warn("[Chatly] Could not load conversations:", error);
  }

  if (activeSessionUserId !== user.id) return;
  startSession({ message });
  subscribeToRealtime(user.id);

  if (profileIssue) {
    showToast(
      isMissingProfilesTable(profileIssue)
        ? "Signed in, but the profiles table is missing. Run supabase/schema.sql."
        : "Signed in, but your profile could not be loaded.",
      "alert-circle",
      "danger"
    );
  } else if (chatLoadIssue) {
    showToast(
      isMissingChatTables(chatLoadIssue)
        ? "Run the updated supabase/schema.sql to create conversations and messages tables."
        : "Could not load your chat history.",
      "alert-circle",
      "danger"
    );
  }
}

async function handleLogin(event) {
  event.preventDefault();
  clearFormErrors(dom.loginForm);
  clearFormError(dom.loginForm);

  const email = dom.loginEmail?.value.trim() || "";
  const password = dom.loginPassword?.value || "";
  let valid = true;

  if (!isValidEmail(email)) {
    setFieldError("login-email", "Enter a valid email address.");
    valid = false;
  }
  if (!password) {
    setFieldError("login-password", "Enter your password.");
    valid = false;
  } else if (password.length < 6) {
    setFieldError("login-password", "Use at least 6 characters.");
    valid = false;
  }
  if (!valid) return;

  if (!isSupabaseConfigured || !supabase) {
    setFormError(dom.loginForm, supabaseConfigMessage());
    showToast("Supabase keys are missing. Add them to .env.", "alert-circle", "danger");
    return;
  }

  authActionInFlight = true;
  setAuthBusy(dom.loginForm, true, "Signing in…");

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setFormError(dom.loginForm, authErrorMessage(error));
      return;
    }

    if (!data.session) {
      setFormError(dom.loginForm, "Your session could not be created. Please try again.");
      return;
    }

    dom.loginForm?.reset();
    await applySession(data.session, { message: "Signed in successfully" });
  } catch (error) {
    setFormError(dom.loginForm, authErrorMessage(error));
  } finally {
    authActionInFlight = false;
    setAuthBusy(dom.loginForm, false);
  }
}

async function handleRegister(event) {
  event.preventDefault();
  clearFormErrors(dom.registerForm);
  clearFormError(dom.registerForm);

  const name = dom.registerName?.value.trim() || "";
  const username = normalizeUsername(dom.registerUsername?.value || "");
  const email = dom.registerEmail?.value.trim() || "";
  const password = dom.registerPassword?.value || "";
  const accepted = Boolean(dom.registerTerms?.checked);
  let valid = true;

  if (name.length < 2) {
    setFieldError("register-name", "Tell us your name.");
    valid = false;
  }
  if (!isValidUsername(username)) {
    setFieldError("register-username", "2–24 letters, numbers, dots, dashes or underscores.");
    valid = false;
  }
  if (!isValidEmail(email)) {
    setFieldError("register-email", "Enter a valid email address.");
    valid = false;
  }
  if (password.length < 6) {
    setFieldError("register-password", "Use at least 6 characters.");
    valid = false;
  }
  if (!accepted) {
    setFieldError("register-terms", "Please accept the terms to continue.");
    valid = false;
  }
  if (!valid) return;

  if (!isSupabaseConfigured || !supabase) {
    setFormError(dom.registerForm, supabaseConfigMessage());
    showToast("Supabase keys are missing. Add them to .env.", "alert-circle", "danger");
    return;
  }

  authActionInFlight = true;
  setAuthBusy(dom.registerForm, true, "Creating account…");

  try {
    const available = await usernameIsAvailable(username);
    if (!available) {
      setFieldError("register-username", "That username is already taken.");
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: name, username },
        emailRedirectTo: window.location.origin + window.location.pathname,
      },
    });

    if (error) {
      setFormError(dom.registerForm, authErrorMessage(error));
      return;
    }

    /* Supabase returns an obfuscated user for an existing email when
       email confirmation is enabled. */
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      setFieldError("register-email", "An account with this email already exists. Sign in instead.");
      return;
    }

    /* Email confirmation is enabled: the account exists, but there is
       no session yet, so the profile row is created by the SQL trigger. */
    if (!data.session) {
      dom.registerForm?.reset();
      setAuthMode("login", { focus: false });
      if (dom.loginEmail) dom.loginEmail.value = email;
      showToast("Account created. Confirm your email, then sign in.", "mail", "success");
      return;
    }

    const profile = profileFromAuthUser(data.user, { username, full_name: name });
    try {
      await upsertProfileRow(data.user.id, profile);
    } catch (profileError) {
      console.warn("[Chatly] Profile creation failed:", profileError);
      showToast(
        isMissingProfilesTable(profileError)
          ? "Account created, but run supabase/schema.sql to create the profiles table."
          : "Account created, but your profile could not be saved.",
        "alert-circle",
        "danger"
      );
    }

    dom.registerForm?.reset();
    await applySession(data.session, { message: "Account created — welcome to Chatly" });
  } catch (error) {
    setFormError(dom.registerForm, authErrorMessage(error));
  } finally {
    authActionInFlight = false;
    setAuthBusy(dom.registerForm, false);
  }
}

async function restoreAuthSession() {
  const urlErrorMessage = consumeAuthUrlError();

  if (!isSupabaseConfigured || !supabase) {
    resetToAuth();
    setFormError(dom.loginForm, urlErrorMessage || supabaseConfigMessage());
    showToast(urlErrorMessage || "Supabase keys are missing. Add them to .env.", "alert-circle", "danger");
    return;
  }

  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;

    if (data.session?.user) {
      if (activeSessionUserId !== data.session.user.id) {
        await applySession(data.session);
      }
    } else {
      resetToAuth();
      if (urlErrorMessage) {
        setFormError(dom.loginForm, urlErrorMessage);
        showToast(urlErrorMessage, "alert-circle", "danger");
      }
    }
  } catch (error) {
    console.warn("[Chatly] Session restore failed:", error);
    resetToAuth();
    const message = urlErrorMessage || authErrorMessage(error);
    setFormError(dom.loginForm, message);
    if (urlErrorMessage) showToast(urlErrorMessage, "alert-circle", "danger");
  }
}

function watchAuthState() {
  if (!supabase) return;

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      if (!signOutInFlight) resetToAuth();
      return;
    }

    if (event === "SIGNED_IN" && session?.user) {
      if (authActionInFlight || activeSessionUserId === session.user.id) return;
      void applySession(session, {
        message: dom.authScreen && !dom.authScreen.hidden ? "Signed in" : "",
      });
      return;
    }

    if (event === "USER_UPDATED" && session?.user) {
      state.user = { ...state.user, email: session.user.email || state.user.email };
      syncUserUI();
      if (dom.profilePage && !dom.profilePage.hidden) populateProfileForm();
    }
  });
}

/* ============================================================
   Profile
   ============================================================ */
function validateProfileForm() {
  clearFormErrors(dom.profileForm);

  const values = {
    name: dom.profileForm.elements.namedItem("name")?.value.trim() || "",
    handle: normalizeUsername(dom.profileForm.elements.namedItem("handle")?.value || ""),
    email: dom.profileForm.elements.namedItem("email")?.value.trim() || "",
    bio: dom.profileForm.elements.namedItem("bio")?.value || "",
  };

  let valid = true;

  if (values.name.length < 2) {
    setFieldError("profile-field-name", "Add your full name.");
    valid = false;
  }
  if (!isValidUsername(values.handle)) {
    setFieldError("profile-field-username", "2–24 letters, numbers, dots, dashes or underscores.");
    valid = false;
  }
  if (!isValidEmail(values.email)) {
    setFieldError("profile-field-email", "Enter a valid email address.");
    valid = false;
  }
  if (values.bio.trim().length > 240) {
    setFieldError("profile-field-bio", "Keep your bio under 240 characters.");
    valid = false;
  }

  return { valid, values };
}

function setProfileSaveBusy(busy) {
  setAuthBusy(dom.profileForm, busy, "Saving…");

  const topBtn = dom.profileSaveTop;
  if (!topBtn) return;

  topBtn.disabled = busy;
  topBtn.setAttribute("aria-busy", String(busy));

  const labelElement = topBtn.querySelector("span");
  if (labelElement) {
    if (busy) {
      if (!topBtn.dataset.busyLabel) {
        topBtn.dataset.busyLabel = labelElement.textContent;
      }
      labelElement.textContent = "Saving…";
    } else if (topBtn.dataset.busyLabel) {
      labelElement.textContent = topBtn.dataset.busyLabel;
      delete topBtn.dataset.busyLabel;
    }
  }
}

async function handleProfileSubmit(event) {
  event.preventDefault();
  if (profileSaveInFlight) return;

  const { valid, values } = validateProfileForm();
  if (!valid) {
    showToast("Check the highlighted fields.", "alert-circle", "danger");
    return;
  }

  if (!isSupabaseConfigured || !supabase) {
    showToast(supabaseConfigMessage(), "alert-circle", "danger");
    return;
  }

  profileSaveInFlight = true;
  setProfileSaveBusy(true);

  try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      resetToAuth({ message: "Your session expired. Sign in again." });
      return;
    }

    if (values.handle !== state.user.handle) {
      const available = await usernameIsAvailable(values.handle, user.id);
      if (!available) {
        setFieldError("profile-field-username", "That username is already taken.");
        return;
      }
    }

    const read = (name) => dom.profileForm.elements.namedItem(name)?.value.trim() || "";
    const nextUser = {
      ...state.user,
      name: values.name,
      handle: values.handle,
      email: user.email || state.user.email,
      phone: read("phone"),
      role: read("role"),
      company: read("company"),
      location: read("location"),
      timezone: read("timezone"),
      bio: values.bio.trim(),
    };

    await upsertProfileRow(user.id, nextUser);

    state.user = nextUser;
    syncUserUI();
    populateProfileForm();
    showToast("Profile updated", "check", "success");
  } catch (error) {
    if (isMissingProfilesTable(error)) {
      showToast("Run supabase/schema.sql to create the profiles table.", "alert-circle", "danger");
    } else if (String(error?.code || "") === "23505") {
      setFieldError("profile-field-username", "That username is already taken.");
    } else {
      showToast(authErrorMessage(error), "alert-circle", "danger");
    }
  } finally {
    profileSaveInFlight = false;
    setProfileSaveBusy(false);
  }
}

function handleProfileReset(event) {
  event.preventDefault();
  populateProfileForm();
  showToast("Draft changes discarded", "reply");
}

/* ============================================================
   Search, filters & conversation list
   ============================================================ */
function updateFilterTabs() {
  $$("[data-filter]").forEach((button) => {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
}

function updateSearchClear() {
  if (!dom.searchClear) return;
  dom.searchClear.hidden = state.query.length === 0;
}

function applySearch(value) {
  state.query = value;
  updateSearchClear();
  renderConversations();
}

function resetSearchState() {
  state.query = "";
  state.filter = "all";
  if (dom.conversationSearch) dom.conversationSearch.value = "";
  updateSearchClear();
  updateFilterTabs();
  renderConversations();
}

function syncSearchShortcutLabel() {
  if (!dom.searchKbd) return;
  const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "";
  dom.searchKbd.textContent = /mac|iphone|ipad|ipod/i.test(platform) ? "⌘K" : "Ctrl K";
}

/* ============================================================
   Auth actions & global click routing
   ============================================================ */
let resetArmed = false;
let resetArmTimer = null;

function requestPreviewReset() {
  if (!resetArmed) {
    resetArmed = true;
    showToast("Click Reset again to clear local preferences", "alert-circle");
    window.clearTimeout(resetArmTimer);
    resetArmTimer = window.setTimeout(() => {
      resetArmed = false;
    }, 4200);
    return;
  }

  resetArmed = false;
  window.clearTimeout(resetArmTimer);
  resetPreviewData();
}

function handleAction(action, event) {
  if (!action) return;

  if (action === "logout") {
    void signOut();
  } else if (action === "forgot-password") {
    showToast("Password recovery is not enabled yet.", "lock");
  } else if (action === "terms") {
    event?.preventDefault();
    showToast("Terms are not part of this build yet.", "file-text");
  } else if (action === "privacy") {
    event?.preventDefault();
    showToast("Your password is handled by Supabase Auth and never stored by Chatly.", "shield");
  } else if (action === "skin-tone") {
    showToast("Emoji skin tone is fixed to the default in this preview.", "smile");
  } else if (action === "wallpaper") {
    showToast("The quiet dot-grid wallpaper is already in place.", "image");
  }
}

function togglePasswordReveal(button) {
  const input = document.getElementById(button.dataset.reveal || "");
  if (!input) return;
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  button.classList.toggle("is-visible", reveal);
  button.setAttribute("aria-pressed", String(reveal));
  button.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
}

function handleGlobalClick(event) {
  const target = event.target;

  const authSwitch = target.closest("[data-auth-switch]");
  if (authSwitch) {
    setAuthMode(authSwitch.dataset.authSwitch);
    return;
  }

  const themeToggle = target.closest("[data-theme-toggle]");
  if (themeToggle) {
    toggleTheme();
    if (themeToggle.closest(".menu")) closeAllPopovers();
    return;
  }

  const themeChoice = target.closest("[data-theme-value]");
  if (themeChoice) {
    setTheme(themeChoice.dataset.themeValue, { announce: true });
    return;
  }

  const reveal = target.closest("[data-reveal]");
  if (reveal) {
    togglePasswordReveal(reveal);
    return;
  }

  const conversationItem = target.closest("[data-conversation-id]");
  if (conversationItem) {
    openConversation(conversationItem.dataset.conversationId);
    return;
  }

  const filter = target.closest("[data-filter]");
  if (filter) {
    state.filter = filter.dataset.filter;
    updateFilterTabs();
    renderConversations();
    return;
  }

  const action = target.closest("[data-action]");
  if (action) {
    handleAction(action.dataset.action, event);
    return;
  }

  const openPageButton = target.closest("[data-open-page]");
  if (openPageButton) {
    openPage(openPageButton.dataset.openPage);
    return;
  }

  if (target.closest("[data-close-page]")) {
    closePages();
    return;
  }

  if (target.closest("[data-open-new-chat]")) {
    openNewChatModal();
    return;
  }

  if (target.closest("[data-close-modal]")) {
    closeNewChatModal();
    return;
  }

  const callButton = target.closest("[data-call]");
  if (callButton) {
    showToast(`${callButton.dataset.call === "video" ? "Video" : "Voice"} calls aren't connected in this preview.`, "phone");
    return;
  }

  const chatAction = target.closest("[data-chat-action]");
  if (chatAction) {
    handleChatAction(chatAction.dataset.chatAction);
    return;
  }

  const setting = target.closest("[data-setting]");
  if (setting) {
    handleSettingToggle(setting.dataset.setting);
    return;
  }

  const messageAction = target.closest("[data-msg-action]");
  if (messageAction) {
    handleMessageAction(messageAction.dataset.msgAction, messageAction.dataset.id, messageAction);
    return;
  }

  const menuMessageAction = target.closest("[data-message-action]");
  if (menuMessageAction) {
    handleMessageMenuAction(menuMessageAction.dataset.messageAction);
    return;
  }

  const reactionToggle = target.closest("[data-reaction-toggle]");
  if (reactionToggle) {
    toggleReaction(reactionToggle.dataset.reactionToggle, reactionToggle.dataset.emoji);
    return;
  }

  const reactionEmoji = target.closest("[data-reaction-emoji]");
  if (reactionEmoji && state.reactionMenuId) {
    toggleReaction(state.reactionMenuId, reactionEmoji.dataset.reactionEmoji);
    return;
  }

  const emojiButton = target.closest("[data-insert-emoji]");
  if (emojiButton) {
    insertEmoji(emojiButton.dataset.insertEmoji);
    return;
  }

  const removeAttachment = target.closest("[data-remove-attachment]");
  if (removeAttachment) {
    removePendingImage(Number(removeAttachment.dataset.removeAttachment));
    return;
  }

  const lightboxButton = target.closest("[data-lightbox-src]");
  if (lightboxButton) {
    closeAllPopovers();
    openLightbox(lightboxButton.dataset.lightboxSrc, lightboxButton.dataset.lightboxCaption || "");
    return;
  }

  const jumpButton = target.closest("[data-jump-to]");
  if (jumpButton) {
    jumpToMessage(jumpButton.dataset.jumpTo);
    return;
  }

  const pickConversation = target.closest("[data-pick-conversation]");
  if (pickConversation) {
    closeNewChatModal();
    openConversation(pickConversation.dataset.pickConversation);
    return;
  }

  const pickUser = target.closest("[data-pick-user]");
  if (pickUser) {
    const selected = userSearchResults.find((user) => user.id === pickUser.dataset.pickUser);
    if (selected) void openDirectChatWithUser(selected);
    return;
  }

  const detailsAction = target.closest("[data-details-action]");
  if (detailsAction) {
    handleDetailsAction(detailsAction.dataset.detailsAction);
    return;
  }

  const detailsFile = target.closest("[data-details-file]");
  if (detailsFile) {
    showToast(`${detailsFile.dataset.detailsFile} is a local preview file.`, "file-text");
  }
}

/* ============================================================
   Event wiring
   ============================================================ */
function wireEvents() {
  dom.loginForm?.addEventListener("submit", handleLogin);
  dom.registerForm?.addEventListener("submit", handleRegister);

  dom.registerTerms?.addEventListener("change", () => {
    if (dom.registerTerms.checked) setFieldError("register-terms", "");
  });

  [dom.loginEmail, dom.loginPassword].forEach((input) => {
    input?.addEventListener("input", () => {
      setFieldError(input.id, "");
      clearFormError(input.closest("form"));
    });
  });
  [dom.registerName, dom.registerUsername, dom.registerEmail, dom.registerPassword].forEach((input) => {
    input?.addEventListener("input", () => {
      setFieldError(input.id, "");
      clearFormError(input.closest("form"));
    });
  });

  dom.conversationSearch?.addEventListener("input", (event) => {
    applySearch(event.target.value);
  });

  dom.searchClear?.addEventListener("click", () => {
    applySearch("");
    dom.conversationSearch?.focus({ preventScroll: true });
  });

  dom.resetSearch?.addEventListener("click", () => {
    resetSearchState();
    dom.conversationSearch?.focus({ preventScroll: true });
  });

  dom.newChatBtn?.addEventListener("click", openNewChatModal);

  dom.newChatSearch?.addEventListener("input", (event) => {
    scheduleUserSearch(event.target.value);
  });

  dom.newChatSearch?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    if (userSearchResults.length === 1) {
      event.preventDefault();
      void openDirectChatWithUser(userSearchResults[0]);
      return;
    }
    const clean = normalizeUsername(event.target.value);
    const exact = userSearchResults.find((user) => normalizeUsername(user.username) === clean);
    if (exact) {
      event.preventDefault();
      void openDirectChatWithUser(exact);
    }
  });

  dom.userMenuBtn?.addEventListener("click", toggleUserMenu);
  dom.chatMenuBtn?.addEventListener("click", toggleChatMenu);

  dom.detailsToggle?.addEventListener("click", toggleDetails);
  dom.detailsClose?.addEventListener("click", () => setDetailsOpen(false));
  dom.detailsBackdrop?.addEventListener("click", () => setDetailsOpen(false));
  dom.chatPerson?.addEventListener("click", () => {
    setDetailsOpen(true);
    closeAllPopovers();
  });

  dom.mobileBack?.addEventListener("click", goBackToList);
  dom.emptyBack?.addEventListener("click", goBackToList);

  dom.emptyListBtn?.addEventListener("click", () => {
    if (window.innerWidth <= 820) {
      goBackToList();
      return;
    }
    const target =
      getFilteredConversations()[0] || sortedConversations()[0] || state.conversations[0];
    if (target) openConversation(target.id);
    else openNewChatModal();
  });

  dom.emojiBtn?.addEventListener("click", () => toggleEmojiPicker());
  dom.attachBtn?.addEventListener("click", () => dom.imageInput?.click());
  dom.imageInput?.addEventListener("change", async (event) => {
    await handleImageFiles(event.target.files);
    event.target.value = "";
  });

  dom.messageInput?.addEventListener("input", () => {
    updateComposerState();
  });

  dom.messageInput?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    const shouldSend =
      (state.settings.enterToSend && !event.shiftKey) ||
      (!state.settings.enterToSend && event.shiftKey);
    if (!shouldSend) return;
    event.preventDefault();
    if (!dom.sendBtn?.disabled) sendMessage();
  });

  dom.messageInput?.addEventListener("paste", (event) => {
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.some((file) => file.type.startsWith("image/"))) return;
    event.preventDefault();
    handleImageFiles(files);
  });

  dom.sendBtn?.addEventListener("click", sendMessage);
  dom.replyCancel?.addEventListener("click", cancelReply);

  dom.lightboxClose?.addEventListener("click", closeLightbox);
  dom.lightbox?.addEventListener("click", (event) => {
    if (event.target === dom.lightbox) closeLightbox();
  });

  dom.resetPreview?.addEventListener("click", requestPreviewReset);
  dom.profileSaveTop?.addEventListener("click", () => dom.profileForm?.requestSubmit());
  dom.profileForm?.addEventListener("submit", handleProfileSubmit);
  dom.profileForm?.addEventListener("reset", handleProfileReset);
  dom.profileForm?.addEventListener("input", (event) => {
    if (event.target.closest("#profile-form") && event.target.id) {
      setFieldError(event.target.id, "");
    }
    if (event.target.name === "bio" && dom.bioCount) {
      dom.bioCount.textContent = String(event.target.value.length);
    }
  });

  wireComposerDropZone();

  document.addEventListener("click", handleGlobalClick);
  document.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.target.closest(".menu, .popover, .emoji-picker")) return;
    if (
      event.target.closest(
        "#user-menu-btn, #chat-menu-btn, #emoji-btn, [data-msg-action='menu'], [data-msg-action='react']"
      )
    ) {
      return;
    }
    closeAllPopovers();
  });

  document.addEventListener("keydown", handleGlobalKeydown);

  let resizeFrame = null;
  window.addEventListener("resize", () => {
    window.cancelAnimationFrame(resizeFrame);
    resizeFrame = window.requestAnimationFrame(() => {
      syncMobileLayout();
      syncDetailsForViewport();
      closeAllPopovers();
    });
  });

  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemThemeChange = () => {
    if (state.theme === "system") paintTheme();
  };
  if (typeof darkQuery.addEventListener === "function") {
    darkQuery.addEventListener("change", onSystemThemeChange);
  } else if (typeof darkQuery.addListener === "function") {
    darkQuery.addListener(onSystemThemeChange);
  }
}

function wireComposerDropZone() {
  const composer = dom.composer;
  if (!composer) return;

  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

  composer.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    composer.classList.add("is-dragging");
  });

  composer.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    composer.classList.add("is-dragging");
  });

  composer.addEventListener("dragleave", (event) => {
    if (event.relatedTarget && composer.contains(event.relatedTarget)) return;
    composer.classList.remove("is-dragging");
  });

  composer.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    composer.classList.remove("is-dragging");
    handleImageFiles(event.dataTransfer.files);
  });
}

function anyPopoverOpen() {
  return [dom.userMenu, dom.chatMenu, dom.messageMenu, dom.reactionPicker, dom.emojiPicker].some(
    (element) => element && !element.hidden
  );
}

function handleGlobalKeydown(event) {
  const appVisible = dom.appScreen && !dom.appScreen.hidden;
  const key = event.key;

  if (
    appVisible &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    key.toLowerCase() === "k"
  ) {
    event.preventDefault();
    dom.conversationSearch?.focus({ preventScroll: true });
    dom.conversationSearch?.select();
    return;
  }

  if (key === "Escape") {
    if (dom.lightbox && !dom.lightbox.hidden) {
      closeLightbox();
    } else if (dom.newChatModal && !dom.newChatModal.hidden) {
      closeNewChatModal();
    } else if (anyPopoverOpen()) {
      closeAllPopovers();
    } else if (window.innerWidth <= 1280 && dom.app?.classList.contains("details-open")) {
      closeDetailsDrawer();
    } else if (
      (dom.profilePage && !dom.profilePage.hidden) ||
      (dom.settingsPage && !dom.settingsPage.hidden)
    ) {
      closePages();
    } else if (state.replyTo) {
      cancelReply();
    }
    return;
  }

  const active = document.activeElement;
  const isTyping =
    active &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable);

  if (key === "/" && !isTyping && appVisible) {
    event.preventDefault();
    dom.conversationSearch?.focus({ preventScroll: true });
  }
}

/* ============================================================
   Boot
   ============================================================ */
function init() {
  cacheDom();
  if (!dom.appScreen || !dom.authScreen) return;

  renderEmojiGrid();
  renderReactionOptions();
  paintTheme();
  syncSearchShortcutLabel();
  syncSettingsUI();
  syncUserUI();
  populateProfileForm();
  updateFilterTabs();
  updateSearchClear();
  setAuthMode("login", { focus: false });
  syncDetailsForViewport();
  syncMobileLayout();
  renderConversations();
  renderDetails();
  wireEvents();
  watchAuthState();
  restoreAuthSession();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
