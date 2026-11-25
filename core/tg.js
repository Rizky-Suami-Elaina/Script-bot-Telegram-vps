"use strict";

const pino = require("pino");
const fs = require("fs");
const os = require("os");
const path = require("path");

const log = pino({ level: process.env.LOG_LEVEL || "info" });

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
  function rich(toReply) {
    return async (t) => {
      if (t && typeof t === "object" && t.buttons) {
        const kb = new InlineKeyboard();
        for (const row of t.buttons) {
          for (const b of row) kb.text(b.text, b.data);
          kb.row();
        }
        return toReply(tgFmt(t.text), { reply_markup: kb });
      }
      if (t && typeof t === "object" && t.noBack) {
        return toReply(tgFmt(t.text), {});
      }
      const kb = new InlineKeyboard();
      kb.text("⬅️ Kembali ke Menu", "menu:main");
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
      let isCmd = false;
      if (/^menu:main$/.test(data)) { text = "/menu"; isMenu = true; }
      else if (/^menu:[1-7]$/.test(data)) { text = "/panduan " + data.slice(5); isMenu = true; }
      else if (/^menu:ai$/.test(data)) { text = "/ai setup"; isMenu = true; }
      else if (/^cmd:[a-z]+$/.test(data)) {
        const CMD_MAP = { aisetup: "/ai setup", aistatus: "/ai status", aiganti: "/ai ganti", ownerstats: "/owner stats", ingatlist: "/ingat list", ingathapus: "/ingat hapus" };
        const k = data.slice(4);
        text = CMD_MAP[k] || ("/" + k); isCmd = true;
      }
      else if (/^dl:[a-z]+$/.test(data)) { text = "/dlhelp " + data.slice(3); isCmd = true; }
      else if (/^neko:[a-z0-9]+:\d+$/.test(data)) {
        const [, id, idx] = data.split(":");
        text = "/nekodl " + id + " " + idx; isCmd = true;
      }
      else if (data === "nekogenres" || /^nekogenres:\d+$/.test(data)) {
        text = "/nekogenres " + (data.includes(":") ? data.split(":")[1] : "0"); isMenu = true;
      }
      else if (/^nekog:[a-z0-9-]+$/.test(data)) {
        text = "/nekogenre " + data.slice(6); isCmd = true;
      }
      else if (/^nekognav:[a-z0-9]+:\d+$/.test(data)) {
        const parts = data.split(":");
        text = "/nekogenrepage " + parts[1] + " " + parts[2]; isCmd = true;
      }
      else if (/^setup:[1234]$/.test(data)) text = "/ai setup_pilih " + data.slice(6);
      else if (/^model:\d+$/.test(data)) text = data.slice(6);
      if (!text) return;
      // Menu tombol: edit pesan yang sama, jangan kirim pesan baru.
      // Tombol lain (setup/model): kirim pesan baru seperti sebelumnya.
      const editReply = rich(async (m, extra) => {
        try {
          return await ctx.editMessageText(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) });
        } catch (e) {
          if (/message is not modified/i.test(e.message || "")) return true;
          return await ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) });
        }
      });
      const normalReply = rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }));
      // Menu kategori dan sub-tombol Lainnya: biarkan tombolnya tetap bisa diklik.
      // Hanya setup/model yang menghapus keyboard pesan asalnya.
      if (!isMenu && !isCmd) {
        try { await ctx.editMessageReplyMarkup({ reply_markup: undefined }); } catch {}
      }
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
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", ...rp });
        else if (/\.(jpg|jpeg|png|webp)$/i.test(fp)) {
          if (/^https?:\/\//i.test(fp)) await ctx.replyWithPhoto(fp, { caption: (cap || "").slice(0, 1000), ...rp });
          else await ctx.replyWithPhoto(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
        }
        else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), ...rp });
      };
      await onMessage({
        userId, platform: "tg", text, isGroup: false, senderName, senderUser,
        reply: isMenu ? editReply : normalReply,
        replyFile: cbReplyFile,
        editMessage: async (messageId, text, extra) => {
          try {
            return await ctx.api.editMessageText(ctx.chat.id, messageId, String(text).slice(0, 4000), { ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
            throw e;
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
        checkAdmin: async () => {
          const m = await ctx.api.getChatMember(ctx.chat.id, ctx.from.id);
          return !!m && (m.status === "creator" || m.status === "administrator");
        },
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
        groupAdmin: isGroup ? {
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
            await ctx.reply(body.slice(0, 4000), { reply_parameters: { message_id: ctx.message.message_id } });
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
        } : null,
        reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", reply_parameters: { message_id: ctx.message.message_id }, ...(extra || {}) })),
        kickUser: async () => {
          await ctx.api.banChatMember(ctx.chat.id, ctx.from.id);
          try { await ctx.api.unbanChatMember(ctx.chat.id, ctx.from.id); } catch {}
        },
        replyFile: async (fp, cap) => {
          if (fs.statSync(fp).size > 150 * 1024 * 1024) {
            await ctx.reply("File di atas 150 MB, tidak bisa dikirim.", { reply_parameters: { message_id: ctx.message.message_id } });
            return;
          }
          if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "", reply_parameters: { message_id: ctx.message.message_id } });
          else if (/\.(jpg|jpeg|png|webp)$/i.test(fp)) {
            if (/^https?:\/\//i.test(fp)) await ctx.replyWithPhoto(fp, { caption: (cap || "").slice(0, 1000), reply_parameters: { message_id: ctx.message.message_id } });
            else await ctx.replyWithPhoto(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), reply_parameters: { message_id: ctx.message.message_id } });
          }
          else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000), reply_parameters: { message_id: ctx.message.message_id } });
        },
        editMessage: async (messageId, text, extra) => {
          try {
            return await ctx.api.editMessageText(ctx.chat.id, messageId, String(text).slice(0, 4000), { ...(extra || {}) });
          } catch (e) {
            if (/message is not modified/i.test(e.message || "")) return true;
            throw e;
          }
        },
        sendAlbum: async (items) => {
          
          const fs2 = require("fs"), { InputFile } = require("grammy");
          for (let i = 0; i < items.length; i += 10) {
            const batch = items.slice(i, i + 10).map((it, j) => {
              let media = it.img;
              if (!/^https?:\/\//i.test(it.img)) {
                try { media = new InputFile(fs2.createReadStream(it.img)); }
                catch { media = it.img; }
              }
              return {
                type: "photo", media,
                ...(i + j === 0 && it.caption ? { caption: it.caption.slice(0, 1000) } : {}),
              };
            });
            await ctx.replyWithMediaGroup(batch, { reply_parameters: { message_id: ctx.message.message_id } });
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
    try {
      const photos = ctx.message.photo || [];
      const best = photos[photos.length - 1];
      const file = await ctx.api.getFile(best.file_id);
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-foto.jpg");
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const caption = ctx.message.caption || "";
      const sendStickerTg = async (fp) => {
        await ctx.replyWithSticker(new (require("grammy").InputFile)(fp));
      };
      if (/^\/(stiker|sticker|smeme)(\s|$)/i.test(caption.trim())) {
        try {
          await require("../commands/stiker").handle({
            userId, platform: "tg", text: caption.trim(), isGroup: false, senderName, senderUser,
            filePath: tmp, fileName: "foto.jpg",
            reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) })),
            replyFile: async () => {}, sendSticker: sendStickerTg,
          });
        } catch (e) { log.error("stiker TG: " + e.message); }
        try { fs.unlinkSync(tmp); } catch {}
        return;
      }
      const sendFile = async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "" });
        else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000) });
      };
      await onFile({ userId, platform: "tg", filePath: tmp, name: "foto.jpg", senderName, reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) })), replyFile: sendFile });
      if (caption.trim()) {
        await onMessage({
          userId, platform: "tg", text: "/tanya " + caption.trim(), isGroup: false, senderName, senderUser,
          reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) })),
          replyFile: async () => {},
        });
      }
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) { await rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }))("Gagal proses foto: " + e.message); }
  });

  bot.on(["message:video", "message:video_note", "message:animation"], async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    try {
      const v = ctx.message.video || ctx.message.video_note || ctx.message.animation;
      if ((v.file_size || 0) > 20 * 1024 * 1024) {
        await rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }))("Video kebesaran — Telegram Bot API cuma bisa unduh file max 20 MB. Kirim video di bawah 20 MB ya.");
        return;
      }
      const file = await ctx.getFile();
      const fn = (v.file_name || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-" + fn);
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      const sendFile = async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "" });
        else await ctx.replyWithVideo(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000) });
      };
      await onFile({ userId, platform: "tg", filePath: tmp, name: fn, senderName, reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) })), replyFile: sendFile });
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) {
      const m = /file is too big/i.test(e.message || "") ? "Video kebesaran — Telegram Bot API cuma bisa unduh file max 20 MB. Kirim video di bawah 20 MB ya." : "Gagal proses video: " + e.message;
      await rich((x, extra) => ctx.reply(String(x).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }))(m);
    }
  });

  bot.on("message:document", async (ctx) => {
    if (ctx.from && ctx.from.is_bot) return;
    const userId = "tg:" + ctx.from.id;
    const senderName = ((ctx.from.first_name || "") + " " + (ctx.from.last_name || "")).trim() || ("user-" + ctx.from.id);
    const senderUser = (ctx.from.username || "").toLowerCase();
    const doc = ctx.message.document;
    if ((doc.file_size || 0) > 20 * 1024 * 1024) {
      await rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }))("File kebesaran (max 20 MB di Telegram).");
      return;
    }
    try {
      const file = await ctx.getFile();
      const tmp = path.join(os.tmpdir(), "wa-tg-" + Date.now() + "-" + (doc.file_name || "file"));
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
      await onFile({ userId, platform: "tg", filePath: tmp, name: doc.file_name || "file", senderName, reply: rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) })), replyFile: async (fp, cap) => {
        if (fp.endsWith(".mp3")) await ctx.replyWithAudio(new (require("grammy").InputFile)(fp), { caption: cap || "" });
        else await ctx.replyWithDocument(new (require("grammy").InputFile)(fp), { caption: (cap || "").slice(0, 1000) });
      } });
      try { fs.unlinkSync(tmp); } catch {}
    } catch (e) { await rich((m, extra) => ctx.reply(String(m).slice(0, 4000), { parse_mode: "HTML", ...(extra || {}) }))("Gagal unduh file: " + e.message); }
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
        if (cfg.welcome_img && /^https?:\/\//i.test(cfg.welcome_img)) {
          try { await ctx.replyWithPhoto(cfg.welcome_img, { caption: teks.slice(0, 1000) }); continue; }
          catch {}
        }
        await ctx.reply(teks.slice(0, 4000));
      }
    } catch (e) { log.error("welcome TG: " + e.message); }
  });

  bot.start();
  try { require("./scheduler").registerTG(bot); } catch {}
  log.info("Telegram terhubung.");
  return bot;
}

module.exports = { startTG };
