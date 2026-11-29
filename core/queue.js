"use strict";
const PQueue = require("p-queue");
const downloadQueue = new PQueue({ concurrency: 4 });
const heavyQueue = new PQueue({ concurrency: 1 });
async function editStatus(ctx, statusMsg, text) {
  if (!statusMsg) return;
  try {
    if (ctx.api && ctx.api.editMessageText) {
      await ctx.api.editMessageText(statusMsg.chat.id, statusMsg.message_id, text);
    } else if (ctx.edit) {
      await ctx.edit(text);
    }
  } catch (e) {}
}
async function deleteStatus(ctx, statusMsg) {
  if (!statusMsg) return;
  try {
    if (ctx.api && ctx.api.deleteMessage) {
      await ctx.api.deleteMessage(statusMsg.chat.id, statusMsg.message_id);
    } else if (ctx.delete) {
      await ctx.delete(statusMsg.message_id);
    }
  } catch (e) {}
}
async function enqueueHeavyTask(ctx, taskName, workerFn) {
  const busy = heavyQueue.pending > 0 || heavyQueue.size > 0;
  const position = heavyQueue.size + 1;
  let statusMsg = null;
  try {
    if (busy) {
      statusMsg = await ctx.reply("⏳ " + taskName + " masuk antrean posisi ke-" + position + ". Mohon tunggu ya.");
    } else {
      statusMsg = await ctx.reply("Memproses " + taskName + "...");
    }
  } catch (e) {}
  return heavyQueue.add(async () => {
    await editStatus(ctx, statusMsg, "Giliranmu tiba! Sedang memproses " + taskName + "...");
    try {
      return await workerFn();
    } finally {
      await deleteStatus(ctx, statusMsg);
    }
  });
}
module.exports = { downloadQueue, heavyQueue, enqueueHeavyTask };
