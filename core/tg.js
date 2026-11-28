"use strict";

const pino = require("pino");
const fs = require("fs");
const os = require("os");
const path = require("path");

const log = pino({ level: process.env.LOG_LEVEL || "info" });

const PHOTO_FILE_IDS = new Map();
const ASSETS_DIR = path.join(__dirname, "..", "assets");
function photoMedia(photo) {
  if (typeof photo !== "string") return photo;
  if (/^https?:\/\//i.test(photo)) return photo;
  if (photo.indexOf(ASSETS_DIR + path.sep) !== 0) return new (require("grammy").InputFile)(photo);
  const fid = PHOTO_FILE_IDS.get(photo);
  if (fid) return fid;
  return new (require("grammy").InputFile)(photo);
}
function cachePhotoId(photo, sent) {
  try {
    if (typeof photo !== "string" || photo.indexOf(ASSETS_DIR + path.sep) !== 0) return;
    const arr = sent && sent.photo;
    if (arr && arr.length) {
      const big = arr[arr.length - 1];
      if (big && big.file_id) PHOTO_FILE_IDS.set(photo, big.file_id);
    }
  } catch {}
}

async function startTG(onMessage, onFile) {
  const token = process.env.BOT_TOKEN || "";
  if (!token) {
    log.warn("BOT_TOKEN kosong — Telegram nonaktif (WA tetap jalan).");
    return null;
  }
  const { Bot } = require("grammy");
  // Di cloud ini, akses internet lewat proxy. node-fetch bawaan grammY
  // tidak memakai proxy dan gagal TLS, jadi pakai global fetch (undici)
  // yang menghormati proxy, dengan hanya meneruskan method/headers/body.
  // PENTING: upload file (sendPhoto/sendVideo/sendAudio/dokumen) memakai
  // body stream/FormData — undici WAJIB diberi duplex: "half", kalau tidak
  // semua kirim file gagal dengan "Network request for 'sendPhoto' failed!"
  // (teks biasa tetap jalan karena bodinya string, bukan stream).
  const proxyFetch = (url, init = {}) => {
    const { method, headers, body } = init;
    const opts = { method, headers, body };
    if (body) {
      const isStream = typeof body.pipe === "function";
      const isForm = typeof FormData !== "undefined" && body instanceof FormData;
      if (isStream || isForm) opts.duplex = "half";
    }
    return globalThis.fetch(url, opts);
  };
  const bot = new Bot(token, { client: { fetch: proxyFetch } });

  const { InlineKeyboard } = require("grammy");
  const NAV_MSG = new Map();
  const NAV_LAST = new Map();
  function navTextFor(key) {
    if (key === "main") return "/menu";
    if (key === "ai") return "/ai setup";
    if (key === "convert") return "/panduan convert";
    if (key === "comic") return "/panduan comic";
    return "/panduan " + key;
  }
  function withBackTo(replyFn, backTo) {
    return async (t) => {
      const tt = (t && typeof t === "object") ? { ...t, backTo: t.backTo || backTo } : { text: t, backTo };
      return replyFn(tt);
    };
  }
  async function checkAdminTG(ctx) {
    const m = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
    return !!m && (m.status === "creator" || m.status === "administrator");
  }
  function makeGroupAdmin(ctx, replyToMsgId) {
    return {
      kick: async (id) => {
        await ctx.api.banChatMember(ctx.chat.id, Number(id));
        try { await ctx.api.unbanChatMember(ctx.chat.id, Number(id)); } catch {}
      },
      promote: async (id) => ctx.api.promoteChatMember(ctx.chat.id, Number(id), {
        can_manage_chat: true, can_delete_messages: true, can_restrict_members: true,
        can_invite_users: true, can_pin_messages: true, can_manage_video_chats: true,
      }),
      demote: async (id) => ctx.api.promoteChatMember(ctx.chat.id, Number(id), {
        can_manage_chat: false, can_delete_messages: false, can_restrict_members: false,
        can_invite_users: false, can_pin_messages: false, can_manage_video_chats: false,
      }),
      mute: async () => ctx.api.setChatPermissions(ctx.chat.id, { can_send_messages: false }),
      unmute: async () => ctx.api.setChatPermissions(ctx.chat.id, {
        can_send_messages: true, can_send_audios: true, can_send_documents: true,
        can_send_photos: true, can_send_videos: true, can_send_video_notes: true,
        can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true,
        can_add_web_page_previews: true,
      }),
      tagAll: async (teks) => {
        let admins = [];
        try { admins = await ctx.api.getChatAdministrators(ctx.chat.id); } catch {}
        const tags = admins
          .filter((a) => a.user && !a.user.is_bot && a.user.username)
          .map((a) => "@" + a.user.username);
        const catatan = "Catatan: Telegram tidak mengizinkan tag semua anggota, jadi hanya admin yang di-tag.";
        const body = "📢 " + teks + (tags.length ? "\n\n" + tags.join(" ") : "") + "\n\n" + catatan;
        await ctx.reply(body.slice(0, 4000), { reply_parameters: { message_id: replyToMsgId } });
        return {};
      },
      listAdmins: async () => {
        const admins = await ctx.api.getChatAdministrators(ctx.chat.id);
        return admins.filter((a) => a.user && !a.user.is_bot).map((a) => ({
          name: ((a.user.first_name || "") + " " + (a.user.last_name || "")).trim() + (a.user.username ? " (@" + a.user.username + ")" : ""),
          id: String(a.user.id),
        }));
      },
      info: async () => {
        const [chat, count, admins] = await Promise.all([
          ctx.api.getChat(ctx.chat.id),
          ctx.api.getChatMemberCount(ctx.chat.id).catch(() => null),
          ctx.api.getChatAdministrators(ctx.chat.id).catch(() => []),
        ]);
        return { title: chat.title, id: String(chat.id), count, admins: admins.length, description: chat.description };
      },
      setTitle: async (nama) => ctx.api.setChatTitle(ctx.chat.id, nama),
    };
  }
  function tgFmt(s) {
    let t = String(s).slice(0, 4000);
    const ph = [];
    t = t.replace(/\*([^*\n]+)\*/g, (_, inner) => {
      ph.push(inner);
      return `\u0000B${ph.length - 1}\u0000`;
    });
    const pre = [];
    t = t.replace(/```([\s\S]*?)```/g, (_, inner) => {
      pre.push(inner);
      return `\u0000P${pre.length - 1}\u0000`;
    });
    t = t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    t = t.replace(/\u0000B(\d+)\u0000/g, (_, i) => `<b>${ph[Number(i)].replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</b>`);
    t = t.replace(/\u0000P(\d+)\u0000/g, (_, i) => `<pre>${pre[Number(i)].replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`);
    return t;
  }
  function rich(toReply, toReplyPhoto) {
    return async (t) => {
      if (t && typeof t === "object" && t.buttons) {
        const kb = new InlineKeyboard();
        for (const row of t.buttons) {
          for (const b of row) kb.text(b.text, b.data);
          kb.row();
        }
        if (t.photo && toReplyPhoto) {
          const extra = { reply_markup: kb };
          if (t.text) { extra.caption = tgFmt(String(t.text).slice(0, 1000)); extra.parse_mode = "HTML"; }
          return toReplyPhoto(t.photo, extra);
        }
        return toReply(tgFmt(t.text || ""), { reply_markup: kb });
      }
      if (t && typeof t === "object" && t.noBack) {
        return toReply(tgFmt(t.text), {});
      }
      const kb = new InlineKeyboard();
      const backTo = (t && typeof t === "object" && typeof t.backTo === "string" && /^(main|[1-8]|ai|convert|comic|anime)$/.test(t.backTo)) ? t.backTo : "main";
      kb.text("⬅️ Kembali ke Menu", "menu:back:" + backTo);
      const text = t && typeof t === "object" ? t.text : t;
      return toReply(tgFmt(text), { reply_markup: kb });
    };
  }

  bot.on("callback_query:data", async (ctx) => {
    try {
      const data = ctx.callbackQuery.data || "";
      const userId = "tg:" + ctx.from.id;
      const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
      const senderUser = (ctx.from.username || "").toLowerCase();
      await ctx.answerCallbackQuery();
      let text = null;
      let isMenu = false;
      let menuKey = null;
      if (/^menu:main$/.test(data)) { text = "/menu"; isMenu = true; menuKey = "main"; }
      else if (/^menu:[1-8]$/.test(data)) { text = "/panduan " + data.slice(5); isMenu = true; menuKey = data.slice(5); }
      else if (/^menu:ai$/.test(data)) { text = "/ai setup"; isMenu = true; menuKey = "ai"; }
      else if (/^menu:convert$/.test(data)) { text = "/panduan convert"; isMenu = true; menuKey = "convert"; }
      else if (/^menu:comic$/.test(data)) { text = "/panduan comic"; isMenu = true; menuKey = "comic"; }
      else if (/^menu:anime$/.test(data)) { text = "/panduan anime"; isMenu = true; menuKey = "anime"; }
      else if (/^menu:back:(main|[1-8]|ai|convert|comic|anime)$/.test(data)) { const key = data.slice(10); text = navTextFor(key); isMenu = true; menuKey = key; }
      else if (/^cmd:[a-z]+$/.test(data)) {
        const CMD_MAP = { aisetup: "/ai setup", aistatus: "/ai status", aiganti: "/ai ganti", ownerstats: "/owner stats", ingatlist: "/ingat list", ingathapus: "/ingat hapus" };
        const k = data.slice(4);
        text = CMD_MAP[k] || ("/" + k); isMenu = true;
      }
      else if (/^dl:[a-z]+$/.test(data)) { text = "/dlpilih " + data.slice(3); isMenu = true; }
      else if (/^neko:[a-z0-9]+:\d+$/.test(data)) {
        const [, id, idx] = data.split(":");
        text = "/nekodl " + id + " " + idx; isMenu = true;
      }
      else if (data === "nekogenres" || /^nekogenres:\d+$/.test(data)) {
        text = "/nekogenres " + (data.includes(":") ? data.split(":")[1] : "0"); isMenu = true;
      }
      else if (/^nekog:[a-z0-9-]+$/.test(data)) {
        text = "/nekogenre " + data.slice(6); isMenu = true;
      }
      else if (/^nekognav:[a-z0-9]+:\d+$/.test(data)) {
        const parts = data.split(":");
        text = "/nekogenrepage " + parts[1] + " " + parts[2]; isMenu = true; menuKey = "2";
      }
      else if (/^comicsite:[a-z]+$/.test(data)) { text = "/komiksitus_pilih " + data.slice(10); isMenu = true; }
      else if (/^comicgenre:[a-z0-9-]+$/.test(data)) { text = "/komikgenre " + data.slice(11); isMenu = true; }
      else if (/^comicgenres:\d+$/.test(data)) { text = "/komikgenrelist " + data.slice(12); isMenu = true; menuKey = "comic"; }
      else if (/^comicgenrep:[a-z0-9-]+:\d+$/.test(data)) {
        const parts = data.split(":");
        text = "/komikgenre " + parts[1] + " " + parts[2]; isMenu = true; menuKey = "comic";
      }
      else if (/^comicchap:[a-z0-9]+:\d+$/.test(data)) {
        const parts = data.split(":");
        text = "/komikchappage " + parts[1] + " " + parts[2]; isMenu = true; menuKey = "comic";
      }
      else if (/^comic:[a-z0-9]+$/.test(data)) { text = "/komikchapter " + data.slice(6); isMenu = true; }
      else if (/^comicch:[a-z0-9]+:\d+$/.test(data)) {
        const parts = data.split(":");
        text = "/komikch " + parts[1] + " " + parts[2]; isMenu = true;
      }
      else if (/^comicdl:[a-z0-9]+:(pdf|img)$/.test(data)) {
        const parts = data.split(":");
        text = "/komikdl " + parts[1] + " " + parts[2]; isMenu = true;
      }
      else if (/^setup:[1234]$/.test(data)) { text = "/ai setup_pilih " + data.slice(6); isMenu = true; }
      else if (/^model:\d+$/.test(data)) { text = data.slice(6); isMenu = true; }
      if (!text) return;
      const srcMsgId = ctx.callbackQuery.message ? ctx.callbackQuery.message.message_id : undefined;
      const chatKey = String(ctx.chat.id);
      const isGroupCb = ctx.chat && (ctx.chat.type === "group" || ctx.chat.type === "supergroup");
      let returnMenu = "main";
      if (srcMsgId && NAV_MSG.has(chatKey + ":" + srcMsgId)) returnMenu = NAV_MSG.get(chatKey + ":" + srcMsgId);
      else if (NAV_LAST.has(chatKey)) returnMenu = NAV_LAST.get(chatKey);
      if (menuKey) {
        if (srcMsgId) NAV_MSG.set(chatKey + ":" + srcMsgId, menuKey);
        NAV_LAST.set(chatKey, menuKey);
      }
      const threadOpts = srcMsgId ? { reply_parameters: { message_id: srcMsgId } } : {};
      const sendThreaded = async (fn, opts) => {
        try { return await fn({ ...threadOpts, ...(opts || {}) }); }
        catch (e) {
          if (/message to be replied not found/i.test(e.message || "")) return await fn(opts || {});
          throw e;
        }
      };
      // Menu tombol: edit pesan yang sama, jangan kirim pesan baru.
      // Cek jenis pesan asal SEKALI di awal supaya tidak ada panggilan API
      // yang terbuang: pesan teks -> editMessageText langsung; pesan foto
      // + teks pendek -> editMessageCaption langsung; sisanya (foto + teks
      // panjang) -> hapus lalu kirim baru. Tanpa pengecekan ini, bot sempat
      // mencoba edit yang pasti gagal dulu (1-2 panggilan sia-sia) sehingga
      // output terasa lambat.
      const srcMsg = (ctx.callbackQuery && ctx.callbackQuery.message) || null;
      const srcIsPhoto = !!(srcMsg && srcMsg.photo);
      const editReplyBase = rich(async (m, extra) => {
        const text = String(m).slice(0, 4000);
        if (!srcIsPhoto) {
          try {
            return await ctx.editMessageText(text, { parse_mode: "HTML", ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
          }
        } else if (text.length <= 1024) {
          try {
            return await ctx.editMessageCaption(text, { parse_mode: "HTML", ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
          }
        }
        try { await ctx.deleteMessage(); } catch {}
        return await ctx.reply(text, { parse_mode: "HTML", ...(extra || {}) });
      }, async (photo, extra) => {
        if (srcIsPhoto) {
          try {
            const r = await ctx.editMessageMedia({ type: "photo", media: photoMedia(photo) }, { ...(extra || {}) });
            cachePhotoId(photo, r);
            return r;
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
          }
        }
        try { await ctx.deleteMessage(); } catch {}
        const sent = await ctx.replyWithPhoto(photoMedia(photo), { ...(extra || {}) });
        cachePhotoId(photo, sent);
        return sent;
      });
      const editReply = withBackTo(editReplyBase, returnMenu);
      const baseNormalReply = rich((m, extra) => sendThreaded((o) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...o }), extra), (photo, extra) => sendThreaded(async (o) => { const sent = await ctx.replyWithPhoto(photoMedia(photo), o); cachePhotoId(photo, sent); return sent; }, extra));
      const normalReply = withBackTo(baseNormalReply, returnMenu);
      // Tombol unduh (mis. episode Nekopoi) harus bisa mengirim file, jadi
      // replyFile di sini nyata — bukan stub. Dulu stub, sehingga perintah
      // dari tombol tidak pernah bisa mengirim foto/video.
      const cbMsgId = ctx.callbackQuery.message ? ctx.callbackQuery.message.message_id : undefined;
      const cbReplyFile = async (fp, cap) => {
        if (fs.statSync(fp).size > 150 * 1024 * 1024) {
          await ctx.reply("File di atas 150 MB, tidak bisa dikirim.", { reply_parameters: { message_id: cbMsgId } });
          return;
        }
        const rp = cbMsgId ? { reply_parameters: { message_id: cbMsgId } } : {};
        const send = async (opts) => {
          if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...opts });
          else if (/\.(jpg|jpeg|png|webp)$/i.test(fp)) {
            if (/^https?:\/\//i.test(fp)) await ctx.replyWithPhoto(fp, { caption: (cap || "").slice(0, 1000), ...opts });
            else await ctx.replyWithPhoto(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
          }
          else if (/\.(pdf|docx|doc|zip|cbz|epub|txt|odt)$/i.test(fp)) await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
          else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
        };
        try { await send(rp); }
        catch (e) {
          if (/message to be replied not found/i.test(e.message || "")) await send({});
          else throw e;
        }
      };
      await onMessage({
        userId, platform: "tg", text, isGroup: isGroupCb, senderName, senderUser,
        chatId: String(ctx.chat.id),
        chatTitle: ctx.chat.title || "",
        checkAdmin: async () => checkAdminTG(ctx),
        groupAdmin: isGroupCb ? makeGroupAdmin(ctx, srcMsgId) : null,
        reply: isMenu ? editReply : normalReply,
        replyFile: cbReplyFile,
        sendAlbum: async (items) => {
          const fs2 = require("fs"), { InputFile } = require("grammy");
          const rp = srcMsgId ? { reply_parameters: { message_id: srcMsgId } } : {};
          const buildBatch = (start) => items.slice(start, start + 10).map((it, j) => {
            let media = it.img;
            if (!/^https?:\/\//i.test(it.img)) {
              try { media = new InputFile(fs2.createReadStream(it.img)); }
              catch { media = it.img; }
            }
            return {
              type: "photo", media,
              ...(start + j === 0 && it.caption ? { caption: it.caption.slice(0, 1000) } : {}),
            };
          });
          for (let i = 0; i < items.length; i += 10) {
            try { await ctx.replyWithMediaGroup(buildBatch(i), rp); }
            catch (e) {
              if (/message to be replied not found/i.test(e.message || "")) await ctx.replyWithMediaGroup(buildBatch(i));
              else throw e;
            }
          }
        },
        editMessage: async (messageId, text, extra) => {
          try {
            return await ctx.api.editMessageText(ctx.chat.id, messageId, String(text).slice(0, 4000), { ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
            try {
              return await ctx.api.editMessageCaption(ctx.chat.id, messageId, String(text).slice(0, 1000), { ...(extra || {}) });
            } catch (e2) {
              if (/message is not modified/i.test(e2.message || "")) return true;
              throw e;
            }
          }
        },
        viaButton: true,
      });
    } catch (e) { log.error("callback TG: " + e.message); }
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    const senderUser = (ctx.from.username || "").toLowerCase();
    let text = ctx.message.text || "";
    text = text.replace(/^[\/.]ai@\S+/i, "/ai");
    const isGroup = ctx.chat && (ctx.chat.type === "group" || ctx.chat.type === "supergroup");
    const textBackTo = NAV_LAST.get(String(ctx.chat.id)) || "main";
    try {
      await onMessage({
        userId, platform: "tg", text, isGroup, senderName, senderUser,
        chatId: String(ctx.chat.id),
        chatTitle: ctx.chat.title || ((ctx.chat.first_name || "") + " " + (ctx.chat.last_name || "")).trim(),
        targetUser: (() => {
          const r = ctx.message.reply_to_message;
          if (!r || !r.from) return null;
          return {
            userId: "tg:" + r.from.id,
            id: String(r.from.id),
            name: ((r.from.first_name || "") + " " + (r.from.last_name || "")).trim() || ("user-" + r.from.id),
          };
        })(),
        checkAdmin: async () => checkAdminTG(ctx),
        deleteMessage: async () => { await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id); },
        sendDoc: async (fp, cap) => {
          await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), {
            caption: (cap || "").slice(0, 1000),
            reply_parameters: { message_id: ctx.message.message_id },
          });
        },
        sendSticker: async (fp) => {
          await ctx.replyWithSticker(new (require("grammy").InputFile)(fp), {
            reply_parameters: { message_id: ctx.message.message_id },
          });
        },
        groupAdmin: isGroup ? makeGroupAdmin(ctx, ctx.message.message_id) : null,
        reply: withBackTo(rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", reply_parameters: { message_id: ctx.message.message_id }, ...(extra || {}) }), async (photo, extra) => { const sent = await ctx.replyWithPhoto(photoMedia(photo), { reply_parameters: { message_id: ctx.message.message_id }, ...(extra || {}) }); cachePhotoId(photo, sent); return sent; }), textBackTo),
        kickUser: async () => {
          await ctx.api.banChatMember(ctx.chat.id, ctx.from.id);
          try { await ctx.api.unbanChatMember(ctx.chat.id, ctx.from.id); } catch {}
        },
        replyFile: async (fp, cap) => {
          if (fs.statSync(fp).size > 150 * 1024 * 1024) {
            await ctx.reply("File di atas 150 MB, tidak bisa dikirim.", { reply_parameters: { message_id: ctx.message.message_id } });
            return;
          }
          const rp = { reply_parameters: { message_id: ctx.message.message_id } };
          const send = async (opts) => {
            if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...opts });
            else if (/\.(jpg|jpeg|png|webp)$/i.test(fp)) {
              if (/^https?:\/\//i.test(fp)) await ctx.replyWithPhoto(fp, { caption: (cap || "").slice(0, 1000), ...opts });
              else await ctx.replyWithPhoto(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
            }
            else if (/\.(pdf|docx|doc|zip|cbz|epub|txt|odt)$/i.test(fp)) await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
            else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...opts });
          };
          try { await send(rp); }
          catch (e) {
            if (/message to be replied not found/i.test(e.message || "")) await send({});
            else throw e;
          }
        },
        editMessage: async (messageId, text, extra) => {
          try {
            return await ctx.api.editMessageText(ctx.chat.id, messageId, String(text).slice(0, 4000), { ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
            try {
              return await ctx.api.editMessageCaption(ctx.chat.id, messageId, String(text).slice(0, 1000), { ...(extra || {}) });
            } catch (e2) {
              if (/message is not modified/i.test(e2.message || "")) return true;
              throw e;
            }
          }
        },
        sendAlbum: async (items) => {

          const fs2 = require("fs"), { InputFile } = require("grammy");
          const rp = { reply_parameters: { message_id: ctx.message.message_id } };
          const buildBatch = (start) => items.slice(start, start + 10).map((it, j) => {
            let media = it.img;
            if (!/^https?:\/\//i.test(it.img)) {
              try { media = new InputFile(fs2.createReadStream(it.img)); }
              catch { media = it.img; }
            }
            return {
              type: "photo", media,
              ...(start + j === 0 && it.caption ? { caption: it.caption.slice(0, 1000) } : {}),
            };
          });
          for (let i = 0; i < items.length; i += 10) {
            try { await ctx.replyWithMediaGroup(buildBatch(i), rp); }
            catch (e) {
              if (/message to be replied not found/i.test(e.message || "")) await ctx.replyWithMediaGroup(buildBatch(i));
              else throw e;
            }
          }
        },
        confirmUpdate: async () => {
          try { await ctx.api.getUpdates({ offset: ctx.update.update_id + 1, limit: 1, timeout: 0 }); } catch {}
        },
      });
    } catch (e) { log.error("handler TG: " + e.message); }
  });

  bot.on("message:photo", async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    const senderUser = (ctx.from.username || "").toLowerCase();
    const rp = { reply_parameters: { message_id: ctx.message.message_id } };
    const rReply = (m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...rp, ...(extra || {}) });
    const isGroupPhoto = ctx.chat && (ctx.chat.type === "group" || ctx.chat.type === "supergroup");
    try {
      const photos = ctx.message.photo || [];
      const best = photos[photos.length - 1];
      const file = await ctx.api.getFile(best.file_id);
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-foto.jpg");
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const caption = ctx.message.caption || "";
      const sendStickerTg = async (fp) => {
        await ctx.replyWithSticker(new (require("grammy").InputFile)(fp), { ...rp });
      };
      if (/^\/(stiker|sticker|smeme)(\s|$)/i.test(caption.trim())) {
        try {
          await require("../commands/stiker").handle({
            userId, platform: "tg", text: caption.trim(), isGroup: isGroupPhoto, senderName, senderUser,
            filePath: tmp, fileName: "foto.jpg",
            reply: rich(rReply),
            replyFile: async () => {}, sendSticker: sendStickerTg,
          });
        } catch (e) { log.error("stiker TG: " + e.message); }
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      const sendFile = async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...rp });
        else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
      };
      await onFile({ userId, platform: "tg", filePath: tmp, name: "foto.jpg", senderName, reply: rich(rReply), replyFile: sendFile });
      if (caption.trim()) {
        await onMessage({
          userId, platform: "tg", text: "/tanya " + caption.trim(), isGroup: isGroupPhoto, senderName, senderUser,
          reply: rich(rReply),
          replyFile: async () => {},
        });
      }
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) { await rich(rReply)("Gagal proses foto: " + e.message); }
  });

  bot.on(["message:video", "message:video_note", "message:animation"], async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    const senderUser = (ctx.from.username || "").toLowerCase();
    const rp = { reply_parameters: { message_id: ctx.message.message_id } };
    const rReply = (m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...rp, ...(extra || {}) });
    try {
      const v = ctx.message.video || ctx.message.video_note || ctx.message.animation;
      if ((v.file_size || 0) > 20 * 1024 * 1024) {
        await rich(rReply)("Video kebesaran — Telegram Bot API cuma bisa unduh file max 20 MB. Kirim video di bawah 20 MB ya.");
        return;
      }
      const file = await ctx.getFile();
      const fn = (v.file_name || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-" + fn);
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const sendFile = async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...rp });
        else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
      };
      await onFile({ userId, platform: "tg", filePath: tmp, name: fn, senderName, reply: rich(rReply), replyFile: sendFile });
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) {
      const m = /file is too big/i.test(e.message || "") ? "Video kebesaran — Telegram Bot API cuma bisa unduh file max 20 MB. Kirim video di bawah 20 MB ya." : "Gagal proses video: " + e.message;
      await rich(rReply)(m);
    }
  });

  bot.on("message:document", async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    const senderUser = (ctx.from.username || "").toLowerCase();
    const rp = { reply_parameters: { message_id: ctx.message.message_id } };
    const rReply = (m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...rp, ...(extra || {}) });
    const doc = ctx.message.document;
    if ((doc.file_size || 0) > 20 * 1024 * 1024) {
      await rich(rReply)("File kebesaran (max 20 MB di Telegram).");
      return;
    }
    try {
      const file = await ctx.getFile();
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-" + (doc.file_name || "file"));
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const caption = (ctx.message.caption || "").trim();
      const convert = require("../commands/convert");
      const cookie = require("../commands/cookie");
      const convMatch = caption.match(/^\/(topdf|todocx)\b/i);
      let convTarget = null;
      let cookieMode = false;
      if (convMatch) {
        convTarget = convMatch[1].toLowerCase() === "topdf" ? "pdf" : "docx";
      } else if (!caption) {
        if (cookie.getPending(userId)) cookieMode = true;
        else convTarget = convert.getPending(userId);
      } else {
        convert.clearPending(userId);
        cookie.clearPending(userId);
      }
      if (cookieMode) {
        const ok = await cookie.handleCookieFile({ filePath: tmp, name: doc.file_name || "file", reply: rich(rReply) });
        if (ok) cookie.clearPending(userId);
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      if (convTarget) {
        const ok = await convert.handleConvertFile({ filePath: tmp, name: doc.file_name || "file", target: convTarget, reply: rich(rReply), replyFile: async (fp, cap) => {
          if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...rp });
          else await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
        } });
        if (ok) convert.clearPending(userId);
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      await onFile({ userId, platform: "tg", filePath: tmp, name: doc.file_name || "file", senderName, reply: rich(rReply), replyFile: async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...rp });
        else await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
      } });
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) { await rich(rReply)("Gagal unduh file: " + e.message); }
  });

  bot.catch((e) => log.error("TG error: " + (e.message || e)));

  bot.on("message:new_chat_members", async (ctx) => {
    try {
      const store = require("../db/store");
      const mod = require("../commands/mod");
      const cfg = store.getMod("tg", String(ctx.chat.id));
      if (!cfg || !cfg.welcome_on) return;
      for (const u of ctx.message.new_chat_members || []) {
        if (u.is_bot) continue;
        const name = (u.first_name || "kawan") + (u.last_name ? " " + u.last_name : "");
        const teks = mod.welcomeText(cfg, name);
        const wrp = { reply_parameters: { message_id: ctx.message.message_id } };
        if (cfg.welcome_img && /^https?:\/\//i.test(cfg.welcome_img)) {
          try { await ctx.replyWithPhoto(cfg.welcome_img, { caption: teks.slice(0, 1000), ...wrp }); continue; }
          catch {}
        }
        await ctx.reply(teks.slice(0, 4000), { ...wrp });
      }
    } catch (e) { log.error("welcome TG: " + e.message); }
  });

  const { run } = require("@grammyjs/runner");
  try { await bot.init(); await bot.api.deleteWebhook(); } catch {}
  run(bot);
  try { require("./scheduler").registerTG(bot); } catch {}
  log.info("Telegram terhubung.");
  return bot;
}

module.exports = { startTG };
