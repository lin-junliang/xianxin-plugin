import moment from "moment";
import md5 from "md5";
import cfg from "../../../lib/config/config.js";
import xxCfg from "../model/xxCfg.js";
import { segment } from "oicq";
import base from "./base.js";
import puppeteer from "../../../lib/puppeteer/puppeteer.js";
import fetch from "node-fetch";
import common from "../../../lib/common/common.js";

const BILI_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** wbi 签名用的字符重排表 */
const WBI_MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
];

let biliCookie = { value: "", time: 0 };
let biliWbiKey = { value: "", time: 0 };

/**
 * 免登录指纹 cookie：B 站动态接口要求有效的 buvid3 + buvid4，
 * 写死的老 cookie 会返回 -352，只有 buvid3 时经常返回空列表
 */
async function getBiliCookie(force = false) {
  if (
    !force &&
    biliCookie.value &&
    Date.now() - biliCookie.time < 30 * 60 * 1000
  ) {
    return biliCookie.value;
  }
  try {
    const res = await fetch("https://api.bilibili.com/x/frontend/finger/spi", {
      headers: { "user-agent": BILI_UA, referer: "https://www.bilibili.com" },
    });
    const json = await res.json();
    const finger = json?.data;
    if (finger?.b_3 && finger?.b_4) {
      biliCookie = {
        value: [
          `buvid3=${finger.b_3}`,
          `buvid4=${finger.b_4}`,
          `b_nut=${Math.floor(Date.now() / 1000)}`,
          "CURRENT_FNVAL=4048",
        ].join("; "),
        time: Date.now(),
      };
    }
  } catch (err) {
    logger.error(`[闲心插件] 获取B站指纹cookie失败: ${err}`);
  }
  return biliCookie.value;
}

/** 获取 wbi 签名 key，缓存一小时 */
async function getBiliWbiKey(force = false) {
  if (
    !force &&
    biliWbiKey.value &&
    Date.now() - biliWbiKey.time < 60 * 60 * 1000
  ) {
    return biliWbiKey.value;
  }
  try {
    const res = await fetch("https://api.bilibili.com/x/web-interface/nav", {
      headers: {
        "user-agent": BILI_UA,
        referer: "https://www.bilibili.com",
        cookie: await getBiliCookie(),
      },
    });
    const json = await res.json();
    const img = json?.data?.wbi_img;
    if (!img) return biliWbiKey.value;
    const raw =
      img.img_url.split("/").pop().split(".")[0] +
      img.sub_url.split("/").pop().split(".")[0];
    const key = raw
      .split("")
      .map((c, i) => raw[WBI_MIXIN_TAB[i]] ?? "")
      .join("")
      .slice(0, 32);
    biliWbiKey = { value: key, time: Date.now() };
  } catch (err) {
    logger.error(`[闲心插件] 获取wbi签名key失败: ${err}`);
  }
  return biliWbiKey.value;
}

/** 带 wbi 签名的接口请求，返回 { ok, status, json() }，失败自动换 cookie 重试 */
async function biliApiGet(baseUrl, params, referer) {
  let origin = "https://www.bilibili.com";
  try {
    origin = new URL(referer).origin;
  } catch {}
  for (let attempt = 0; attempt < 3; attempt++) {
    const key = await getBiliWbiKey(attempt > 0);
    const query = { ...params, wts: Math.floor(Date.now() / 1000) };
    const qs = Object.keys(query)
      .sort()
      .map(
        (k) =>
          `${encodeURIComponent(k)}=${encodeURIComponent(
            String(query[k]).replace(/[!'()*]/g, ""),
          )}`,
      )
      .join("&");
    const url = `${baseUrl}?${qs}${key ? `&w_rid=${md5(qs + key)}` : ""}`;
    try {
      const res = await fetch(url, {
        headers: {
          "user-agent": BILI_UA,
          referer,
          origin,
          accept: "application/json, text/plain, */*",
          cookie: await getBiliCookie(),
        },
      });
      const json = await res.json().catch(() => null);
      if (json?.code === 0) {
        return { ok: true, status: res.status, json: async () => json };
      }
      if ([-352, -403, -412].includes(json?.code)) {
        await getBiliCookie(true);
        continue;
      }
      return { ok: res.ok, status: res.status, json: async () => json };
    } catch (err) {
      logger.error(`[闲心插件] 请求B站接口失败 ${baseUrl}: ${err}`);
    }
  }
  return { ok: false, status: 0, json: async () => ({ code: -1 }) };
}

export default class Bilibili extends base {
  constructor(e) {
    super(e);
    this.model = "bilibili";
  }

  async getBilibiliUserInfo(uid) {
    return biliApiGet(
      "https://api.bilibili.com/x/web-interface/card",
      { mid: uid },
      `https://space.bilibili.com/${uid}`,
    );
  }

  /** up 详情：卡片信息 + 粉丝数 + 直播状态，原第三方代理 api.obfs.dev 已失效 */
  async getBilibiliUserInfoDetail(uid) {
    const [cardRes, statRes, liveRes] = await Promise.all([
      this.getBilibiliUserInfo(uid),
      biliApiGet(
        "https://api.bilibili.com/x/relation/stat",
        { vmid: uid },
        `https://space.bilibili.com/${uid}`,
      ),
      biliApiGet(
        "https://api.live.bilibili.com/room/v1/Room/getRoomInfoOld",
        { mid: uid },
        "https://live.bilibili.com",
      ),
    ]);

    const cardJson = await cardRes.json();
    if (!cardRes.ok || cardJson?.code !== 0 || !cardJson?.data?.card) {
      return { ok: false, status: cardRes.status, json: async () => cardJson };
    }

    const card = cardJson.data.card;
    const statJson = await statRes.json();
    const liveJson = await liveRes.json();
    const liveRoom = liveJson?.code === 0 ? liveJson.data : null;

    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 0,
        data: {
          card: {
            name: card.name,
            sex: card.sex,
            level_info: card.level_info,
            fans: statJson?.data?.follower ?? card.fans,
          },
          live: liveRoom
            ? {
                title: liveRoom.title,
                liveStatus: liveRoom.liveStatus,
                url: liveRoom.url,
              }
            : null,
        },
      }),
    };
  }

  /** 指定 up 的动态列表，空列表多为风控降级，换 cookie 重试几次 */
  async getBilibiliDynamicInfo(uid) {
    const url = "https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space";
    const params = {
      offset: "",
      host_mid: uid,
      timezone_offset: -480,
      features: "itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote",
    };
    const referer = `https://space.bilibili.com/${uid}/dynamic`;

    let last = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await biliApiGet(url, params, referer);
      last = res;
      const json = await res.json();
      if (json?.code !== 0) return res;
      if (json?.data?.items?.length) return res;
      await getBiliCookie(true);
      await common.sleep(1200);
    }
    return last;
  }

  async getBilibiliUp(keyword) {
    return biliApiGet(
      "https://api.bilibili.com/x/web-interface/wbi/search/type",
      { search_type: "bili_user", keyword, page: 1 },
      "https://search.bilibili.com",
    );
  }

  /** 拉取 up 最近的 count 条动态，逐条推送到主人私聊，用于测试与补推 */
  async pushToMaster(uid, count = 3) {
    const masterQQ = (cfg.masterQQ || [])[0];
    if (!masterQQ) return { ok: false, msg: "未配置主人QQ" };

    const res = await this.getBilibiliDynamicInfo(uid);
    const json = await res.json();
    if (!res.ok || json?.code !== 0) {
      return { ok: false, msg: `拉取动态失败 code=${json?.code}` };
    }

    const items = (json?.data?.items || []).slice(
      0,
      Math.max(1, Math.min(Number(count) || 3, 10)),
    );
    if (!items.length) return { ok: false, msg: "该up最近没有动态" };

    const root = this.e?.bot || global.Bot;
    const client = root?.[root?.uin] ?? root;
    const setData = xxCfg.getConfig("bilibili", "set");
    let sent = 0;

    for (const item of items) {
      let msg = null;
      try {
        const data = this.dynamicDataHandle(item);
        if (data) {
          const ret = await this.render(data);
          msg = ret?.img?.[0] || null;
        }
      } catch (err) {
        logger.error(`[闲心插件] 动态出图失败: ${err}`);
      }
      if (!msg) {
        msg = this.buildDynamic(
          item?.modules?.module_author?.name || String(uid),
          item,
          false,
          setData,
        );
        if (!msg || msg === "continue") continue;
      }
      await client
        ?.sendPrivateMsg(Number(masterQQ), msg)
        .catch((err) => logger.error(`[闲心插件] 测试推送失败: ${err}`));
      sent++;
      await common.sleep(1000);
    }
    return { ok: true, sent, total: items.length };
  }



  /** 本群生效的订阅：有独立配置用自己的（空配置=不推），否则用默认配置 */
  effectiveUps(pushData, groupId) {
    const own = (pushData || {})[groupId];
    if (Array.isArray(own)) return own;
    return Array.isArray(pushData?.default) ? pushData.default : [];
  }

  /** 机器人已加入的群号 */
  botGroupIds() {
    const ids = [];

    try {
      const bot = global.Bot;
      const uin = bot?.uin;
      const gl = uin ? bot[uin]?.gl : null;

      if (gl && typeof gl.values === "function") {
        for (const info of gl.values()) {
          const id = String(info?.group_id ?? "").trim();

          if (id) ids.push(id);
        }
      }
    } catch {}

    return ids;
  }

  /** 推送测试：按订阅规则取本群最近的 count 条动态，按时间从早到晚推送，忽略时间窗与去重 */
  async testPush(groupId, count = 5) {
    let setData = xxCfg.getConfig("bilibili", "set");
    let pushData = xxCfg.getConfig("bilibili", "push");
    let ups = this.effectiveUps(pushData, groupId);

    this.key = "Yz:xianxin:bilibili:upPush:";

    /** 汇总所有订阅up的候选动态 */
    const candidates = [];

    for (let up of ups) {
      const response = await this.getBilibiliDynamicInfo(up.uid);
      if (!response.ok) continue;

      const res = await response.json();
      if (res.code != 0) continue;

      for (let item of res?.data?.items || []) {
        if (!item?.id_str) continue;
        if (item.type == "DYNAMIC_TYPE_FORWARD" && !setData.pushTransmit) {
          continue;
        }
        if (up.type && up.type.length && !up.type.includes(item.type)) {
          continue;
        }
        candidates.push({ up, item });
      }

      await common.sleep(2000);
    }

    /** 取时间最新的 count 条，再按从早到晚的顺序发出 */
    candidates.sort(
      (a, b) =>
        (b.item?.modules?.module_author?.pub_ts || 0) -
        (a.item?.modules?.module_author?.pub_ts || 0),
    );

    const picked = candidates.slice(0, count).reverse();

    let sent = 0;
    let skipped = 0;

    for (let { up, item } of picked) {
      const ret = await this.sendDynamic(groupId, up.name, item, setData, true);
      if (ret === "sent") sent++;
      else skipped++;
    }

    return {
      ups: ups.length,
      candidates: candidates.length,
      sent,
      skipped,
    };
  }

  async upTask(groupId) {
    let setData = xxCfg.getConfig("bilibili", "set");
    let pushData = xxCfg.getConfig("bilibili", "push");

    /** 传入 groupId 时只处理该群（群内手动推送），否则处理全部群（定时任务） */
    if (groupId) {
      pushData = { [groupId]: this.effectiveUps(pushData, groupId) };
    } else if (Array.isArray(pushData.default) && pushData.default.length) {
      /** 有默认配置时：没有独立配置的群（机器人已加入的群）都按默认配置推 */
      const defaultUps = pushData.default;
      const merged = {};

      for (const key of Object.keys(pushData)) {
        if (key === "default") continue;
        if (Array.isArray(pushData[key])) merged[key] = pushData[key];
      }

      for (const id of this.botGroupIds()) {
        if (!(id in merged)) merged[id] = defaultUps;
      }

      pushData = merged;
    }

    // 推送2小时内的B站动态
    let interval = 7200;

    let pushed = 0;
    let skipped = 0;
    let willPushCount = 0;

    // 存放直播状态信息
    let lastLiveStatusInfo = {};

    let lastTemp = await redis.get("xianxin:bililive:lastlivestatus");

    if (lastTemp) {
      lastLiveStatusInfo = JSON.parse(lastTemp);
    }

    const uidMap = new Map();

    // 存放获取的所有动态 key为uid value为数组
    const dynamicList = {};
    /** 同一轮里相同 up 只请求一次（多群订阅同一 up 时不再重复打接口） */
    const fetched = new Map();
    let fetchFailed = 0;

    for (let key in pushData) {
      const ups = pushData[key] || [];
      for (let up of ups) {
        if (!lastTemp) {
          lastLiveStatusInfo[`${up.uid}`] = 0;
        }

        let remote = fetched.get(up.uid);

        if (!remote) {
          remote = { ok: false, items: [] };

          try {
            const response = await this.getBilibiliDynamicInfo(up.uid);

            if (response.ok) {
              const res = await response.json();

              if (res.code == 0) {
                remote = { ok: true, items: res?.data?.items || [], code: 0 };
              } else {
                remote = { ok: false, items: [], code: res.code };
              }
            }
          } catch (err) {
            logger.error(
              `[闲心插件] 拉取 ${up.uid} 动态失败：${err?.message || err}`,
            );
          }

          fetched.set(up.uid, remote);

          if (!remote.ok || !remote.items.length) {
            fetchFailed++;
            logger.mark(
              `[闲心插件] ${up.name || up.uid} 本轮没取到动态（code=${remote.code ?? "-"}）`,
            );
          }

          await common.sleep(2000);
        }

        if (remote.ok) {
          dynamicList[up.uid] = remote.items;
        }

        uidMap.set(up.uid, {
          groupIds: Array.from(
            new Set([
              ...((uidMap.get(up.uid) && uidMap.get(up.uid).groupIds) || []),
              key,
            ])
          ),
          upName: up.name,
          type: up.type || [],
        });
      }
    }

    if (fetchFailed) {
      logger.mark(
        `[闲心插件] 本轮共 ${fetched.size} 个up，其中 ${fetchFailed} 个拉取异常或返回空列表`,
      );
    }

    let now = Date.now() / 1000;

    this.key = "Yz:xianxin:bilibili:upPush:";

    for (let [key, value] of uidMap) {
      // const accInfoRes = await this.getBilibiliUserInfo(key);

      const tempDynamicList = dynamicList[key] || [];

      const willPushDynamicList = [];

      for (let dynamicItem of tempDynamicList) {
        let author = dynamicItem?.modules?.module_author || {};
        if (!author?.pub_ts) continue;
        /** 不满足时间的不放入待推送动态 */
        if (Number(now - author.pub_ts) > interval) {
          continue;
        }
        /** 不放入直播的动态，直接走新接口 */
        // if (dynamicItem.type == "DYNAMIC_TYPE_LIVE_RCMD") {
        //   continue;
        // }
        /** 如果关闭了转发动态不推送, 那么直接在这里不放入待推送数据里 */
        if (
          dynamicItem.type == "DYNAMIC_TYPE_FORWARD" &&
          !setData.pushTransmit
        ) {
          continue;
        }
        willPushDynamicList.push(dynamicItem);
      }

      willPushCount += willPushDynamicList.length;
      const pushMapInfo = value || {};

      const { groupIds, upName, type } = pushMapInfo;

      // if (accInfoRes.ok) {
      //   const accInfoResJsonData = await accInfoRes.json();

      //   const data = accInfoResJsonData?.data || null;
      //   if (data && data.live_room) {
      //     if (
      //       `${lastLiveStatusInfo[key] || 0}${data.live_room.liveStatus}` ==
      //       "01"
      //     ) {
      //       willPushDynamicList.push({
      //         id_str: `${new Date().getTime()}`,
      //         type: "DYNAMIC_TYPE_LIVE_RCMD",
      //         title: data.live_room.title,
      //         url: this.formatUrl(data.live_room.url),
      //         cover: data.live_room.cover,
      //         name: data.name,
      //         face: data.face,
      //       });
      //     }
      //     lastLiveStatusInfo[key] = data.live_room.liveStatus;

      //     await redis.set(
      //       "xianxin:bililive:lastlivestatus",
      //       JSON.stringify(lastLiveStatusInfo),
      //       { EX: 60 * 60 }
      //     );
      //   }
      // }

      /** 按时间从早到晚推送 */
      willPushDynamicList.sort(
        (a, b) =>
          (a?.modules?.module_author?.pub_ts || 0) -
          (b?.modules?.module_author?.pub_ts || 0),
      );

      for (let pushDynamicData of willPushDynamicList) {
        if (groupIds && groupIds.length) {
          for (let groupId of groupIds) {
            /** 如果禁用了type那么不发送指令 */
            if (type && type.length && !type.includes(pushDynamicData.type)) {
              skipped++;
              continue;
            }

            const ret = await this.sendDynamic(
              groupId,
              upName,
              pushDynamicData,
              setData,
            );
            if (ret === "sent") pushed++;
            else skipped++;
          }
        }
      }
      await common.sleep(1000);
    }

    return { ups: uidMap.size, checked: willPushCount, pushed, skipped };
  }

  // 推送消息失败重试
  // async pushAgain(groupId, msg) {
  //   await common.sleep(5000);
  //   Bot.pickGroup(groupId)
  //     .sendMsg(msg)
  //     .catch((err) => {
  //       logger.error(`群[${groupId}]第二次推送失败：${JSON.stringify(err)}`);
  //     });

  //   return;
  // }

  /**
   * 取真实账号实例：Lain-plugin 把 global.Bot 换成了 Proxy，
   * 直接调 proxy 上的 sendGroupMsg 会因内部 this.pickGroup 命中 Proxy 不变量检查而抛
   * `'get' on proxy: property 'pickGroup' is a read-only and non-configurable ...`
   */
  realBot(bot) {
    const g = global.Bot;
    if (!g) return bot;
    try {
      if (bot && bot.uin && g[bot.uin]) return g[bot.uin];
      if (g.uin && g[g.uin]) return g[g.uin];
    } catch (err) {
      logger.error(`[闲心插件] 获取账号实例失败：${err?.message || err}`);
    }
    return bot || g;
  }

  /**
   * 发送群消息：失败重试一次，仍失败则返回 false。
   * 调用方只有发送成功才写去重标记，避免发送失败也把动态吞掉（原本先写标记导致失败即永丢）。
   */
  async sendToGroup(bot, groupId, msg) {
    const send = (b) => b.sendGroupMsg(Number(groupId), msg);
    const real = this.realBot(bot);
    try {
      await send(real);
      return true;
    } catch (err) {
      logger.error(
        `群[${groupId}]推送失败：${err?.message || err?.toString?.() || err}`,
      );
      await common.sleep(3000);
      try {
        await send(real);
        logger.mark(`群[${groupId}]重试推送成功`);
        return true;
      } catch (err2) {
        logger.error(
          `群[${groupId}]重试仍失败：${err2?.message || err2?.toString?.() || err2}`,
        );
        return false;
      }
    }
  }

  async sendDynamic(groupId, upName, pushDynamicData, setData, skipCache = false) {
    const id_str = pushDynamicData.id_str;

    if (!skipCache) {
      let sended = await redis.get(`${this.key}${groupId}:${id_str}`);
      if (sended) return "skip";
    }

    const bot = this.e?.bot || global.Bot;
    const mark = () => {
      if (!skipCache) {
        redis.set(`${this.key}${groupId}:${id_str}`, "1", { EX: 3600 * 10 });
      }
    };

    if (!!setData.pushMsgMode) {
      const data = this.dynamicDataHandle(pushDynamicData);
      // 包含关键字不推送
      let banWords = eval(`/${setData.banWords.join("|")}/g`);
      if (new RegExp(banWords).test(`${data.data.title}${data.data.content}`)) {
        mark();
        return "skip";
      }

      if (!this[id_str]) {
        const dynamicMsg = await this.render(data);
        const { img, code } = dynamicMsg;

        this[id_str] = {
          img: img[0],
        };
      }

      const ok = await this.sendToGroup(bot, groupId, this[id_str].img);

      if (!ok) return "fail";

      mark();
      await common.sleep(1000);
      return "sent";
    } else {
      const dynamicMsg = this.buildDynamic(
        upName,
        pushDynamicData,
        false,
        setData
      );

      if (!skipCache) {
        redis.set(`${this.key}${groupId}:${id_str}`, "1", { EX: 3600 * 10 });
      }

      if (dynamicMsg == "continue") {
        return "skip";
      }

      // 包含关键字不推送
      let banWords = eval(`/${setData.banWords.join("|")}/g`);
      if (new RegExp(banWords).test(dynamicMsg.join(""))) {
        return "skip";
      }

      const ok = await this.sendToGroup(bot, groupId, dynamicMsg);

      if (!ok) {
        await redis.del(`${this.key}${groupId}:${id_str}`);
        return "fail";
      }

      await common.sleep(1000);
      return "sent";
    }
  }

  dynamicDataHandle = (data) => {
    const BiliDrawDynamicLinkUrl = "https://m.bilibili.com/dynamic/";
    let desc,
      pics = [];
    let dynamic = { data: {} };

    let author = data?.modules?.module_author || {};

    dynamic.data.face = author.face;
    dynamic.data.name = author.name;

    dynamic.data.pendant = author?.pendant?.image || data?.pendant?.image;

    dynamic.data.created = moment().format("YYYY年MM月DD日 HH:mm:ss");

    dynamic.data.type = data.type;

    /** 新版动态把正文与配图放在 major.opus 里，desc 可能不存在，这里先做统一兜底 */
    const md = data?.modules?.module_dynamic || {};
    const opus = md?.major?.opus || {};
    const opusText = opus?.summary?.text || "";
    const descText = md?.desc?.text || "";
    const baseContent = opusText || descText;
    const opusPics = (opus?.pics || [])
      .map((item) => item?.url || item?.src)
      .filter(Boolean);
    const pubTs = author.pub_ts
      ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
      : "";

    dynamic.data.title = opus?.title || "";
    dynamic.data.content = baseContent;
    dynamic.data.url = `${BiliDrawDynamicLinkUrl}${data.id_str}`;
    dynamic.data.pubTime = author.pub_time || "";
    dynamic.data.pubTs = pubTs;
    dynamic.data.pics = opusPics;
    dynamic.data.category = "动态";

    if (data.type == "DYNAMIC_TYPE_AV") {
      desc = data?.modules?.module_dynamic?.major?.archive || {};
      dynamic.data.title = desc.title;
      dynamic.data.content = desc.desc;
      dynamic.data.url = this.formatUrl(desc.jump_url);
      dynamic.data.pubTime = author.pub_time;
      dynamic.data.pubTs = moment(author.pub_ts * 1000).format(
        "YYYY年MM月DD日 HH:mm:ss"
      );
      dynamic.data.category = "视频动态";
      dynamic.data.pics = [desc.cover];
    } else if (data.type == "DYNAMIC_TYPE_WORD") {
      dynamic.data.category = "图文动态";
    } else if (
      data.type == "DYNAMIC_TYPE_DRAW" ||
      data.type == "DYNAMIC_TYPE_OPUS"
    ) {
      pics = (md?.major?.draw?.items || [])
        .map((item) => item?.src)
        .filter(Boolean);
      if (!pics.length) pics = opusPics;
      dynamic.data.pics = pics;
      dynamic.data.category = "图文动态";
    } else if (data.type == "DYNAMIC_TYPE_ARTICLE") {
      desc = md?.major?.article || {};
      if (desc.covers && desc.covers.length) {
        pics = desc.covers;
      }
      dynamic.data.title = desc.title || dynamic.data.title;
      dynamic.data.content = "";
      dynamic.data.url = this.formatUrl(desc.jump_url);
      dynamic.data.pics = pics;
      dynamic.data.category = "文章动态";
    } else if (data.type == "DYNAMIC_TYPE_FORWARD") {
      dynamic.data.pics = data.cover ? [data.cover] : opusPics;
      dynamic.data.orig = data.orig ? this.dynamicDataHandle(data.orig) : null;
      dynamic.data.category = "转发动态";
    } else if (data.type == "DYNAMIC_TYPE_LIVE_RCMD") {
      desc = md?.major?.live_rcmd?.content;
      if (!desc) return;
      desc = JSON.parse(desc);
      desc = desc?.live_play_info;
      if (!desc) return;
      dynamic.data.title = desc.title;
      dynamic.data.content = "";
      dynamic.data.pubTime = "";
      dynamic.data.pubTs = "";
      dynamic.data.url = desc.link;
      dynamic.data.pics = [desc.cover];
      dynamic.data.category = "直播动态";
    }

    return {
      ...this.screenData,
      saveId: data.id_str,
      ...dynamic,
    };
  };

  /**
   * 处理b站动态页图片生成
   * @param {object} param
   * @returns {img: string[], code: string}
   */
  async render(param) {
    try {
      const img = await puppeteer.screenshot("bilibili", {
        ...param,
        imgType: "jpeg",
        quality: 90,
      });
      if (!img) return { img: [], code: "limit" };
      return { img: [img], code: "success" };
    } catch (error) {
      logger.error(`图片生成失败:${this.model}:${error}`);
      return { img: [], code: "limit" };
    }
  }

  // 生成动态消息文字内容
  buildDynamic(upName, dynamic, isForward, setData) {
    const BiliDrawDynamicLinkUrl = "https://m.bilibili.com/dynamic/";
    let desc, msg, pics, author;
    let title = `B站【${upName}】动态推送：\n`;

    switch (dynamic.type) {
      case "DYNAMIC_TYPE_AV":
        desc = dynamic?.modules?.module_dynamic?.major?.archive;
        author = dynamic?.modules?.module_author;
        if (!desc && !author) return;

        title = `B站【${upName}】视频动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `标题：${desc.title}\n`,
          `${desc.desc}\n`,
          `链接：${this.formatUrl(desc.jump_url)}\n`,
          `时间：${
            author
              ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
              : ""
          }\n`,
          segment.image(desc.cover),
        ];

        return msg;
      case "DYNAMIC_TYPE_WORD":
        desc = dynamic?.modules?.module_dynamic?.desc;
        author = dynamic?.modules?.module_author;
        if (!desc && !author) return;

        title = `B站【${upName}】动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `内容：${this.dynamicContentLimit(desc.text, setData)}\n`,
          `链接：${BiliDrawDynamicLinkUrl}${dynamic.id_str}\n`,
          `时间：${
            author
              ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
              : ""
          }`,
        ];

        return msg;
      case "DYNAMIC_TYPE_DRAW":
        desc = dynamic?.modules?.module_dynamic?.desc;
        pics = dynamic?.modules?.module_dynamic?.major?.draw?.items;
        author = dynamic?.modules?.module_author;
        if (!desc && !pics && !author) return;

        const dynamicPicCountLimit = setData.pushPicCountLimit || 3;

        if (pics.length > dynamicPicCountLimit)
          pics.length = dynamicPicCountLimit;

        pics = pics.map((item) => {
          return segment.image(item.src);
        });

        title = `B站【${upName}】图文动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `${this.dynamicContentLimit(desc.text, setData)}\n`,
          `链接：${BiliDrawDynamicLinkUrl}${dynamic.id_str}\n`,
          `时间：${
            author
              ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
              : ""
          }\n`,
          ...pics,
        ];

        return msg;
      case "DYNAMIC_TYPE_ARTICLE":
        desc = dynamic?.modules?.module_dynamic?.major?.article;
        author = dynamic?.modules?.module_author;
        if (!desc && !author) return;

        pics = [];
        if (desc.covers && desc.covers.length) {
          pics = desc.covers.map((item) => {
            return segment.image(item);
          });
        }

        title = `B站【${upName}】文章动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `标题：${desc.title}\n`,
          `链接：${this.formatUrl(desc.jump_url)}\n`,
          `时间：${
            author
              ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
              : ""
          }\n`,
          ...pics,
        ];

        return msg;
      case "DYNAMIC_TYPE_FORWARD":
        desc = dynamic?.modules?.module_dynamic?.desc;
        author = dynamic?.modules?.module_author;
        if (!desc && !author) return;
        if (!dynamic.orig) return;

        let orig = this.buildDynamic(upName, dynamic.orig, true, setData);
        if (orig && orig.length) {
          orig = orig.slice(2);
        } else {
          return false;
        }

        title = `B站【${upName}】转发动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `${this.dynamicContentLimit(desc.text, setData)}\n`,
          `链接：${BiliDrawDynamicLinkUrl}${dynamic.id_str}\n`,
          `时间：${
            author
              ? moment(author.pub_ts * 1000).format("YYYY年MM月DD日 HH:mm:ss")
              : ""
          }\n`,
          "\n---以下为转发内容---\n",
          ...orig,
        ];

        return msg;
      case "DYNAMIC_TYPE_LIVE_RCMD":
        desc = dynamic?.modules?.module_dynamic?.major?.live_rcmd?.content;
        if (!desc) return;
        desc = JSON.parse(desc);
        desc = desc?.live_play_info;
        if (!desc) return;
        title = `B站【${upName}】直播动态推送：\n`;
        msg = [
          title,
          `-----------------------------\n`,
          `标题：${desc.title}\n`,
          `链接：${desc.link}\n`,
          segment.image(desc.cover),
        ];

        return msg;
      default:
        Bot.logger.mark(`未处理的B站推送【${upName}】：${dynamic.type}`);
        return "continue";
    }
  }

  // 限制文字模式下动态内容的字数和行数
  dynamicContentLimit(content, setData) {
    content = content.split("\n");

    let lenLimit = setData.pushContentLenLimit || 100;
    let lineLimit = setData.pushContentLineLimit || 5;

    if (content.length > lineLimit) content.length = lineLimit;

    let contentLen = 0;
    let outLen = false;
    for (let i = 0; i < content.length; i++) {
      let len = lenLimit - contentLen;

      if (outLen) {
        content.splice(i--, 1);
        continue;
      }
      if (content[i].length > len) {
        content[i] = content[i].substr(0, len);
        content[i] = `${content[i]}...`;
        contentLen = lenLimit;
        outLen = true;
      }
      contentLen += content[i].length;
    }

    return content.join("\n");
  }

  // 处理斜杠开头的url
  formatUrl(url) {
    if (url.indexOf("//") == 0) {
      return `https:${url}`;
    }
    return url;
  }
}
