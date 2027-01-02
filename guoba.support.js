import xxCfg from "./model/xxCfg.js";

const group = (label) => ({ component: "SOFT_GROUP_BEGIN", label });

const field = (
  field,
  label,
  defaultValue,
  bottomHelpMessage,
  component = "Input",
  componentProps = {},
) => ({
  field,
  label,
  defaultValue,
  bottomHelpMessage,
  component,
  componentProps,
});

const flag = (key, label, help, value = false) =>
  field(key, label, value, help, "Switch");

const number = (key, label, value, min, max, help) =>
  field(key, label, value, help, "InputNumber", { min, max, precision: 0 });

const select = (key, label, value, choices, help, props = {}) =>
  field(key, label, value, help, "Select", {
    ...props,
    options: choices.map(([value, label]) => ({ value, label })),
  });

const pushStatus = [
  [0, "不推送"],
  [1, "推送"],
];

/**
 *  支持锅巴配置
 */
export function supportGuoba() {
  return {
    pluginInfo: {
      name: "xianxin-plugin",
      title: "xianxin-plugin",
      author: "@闲心",
      authorLink: "https://github.com/xianxincoder",
      link: "https://github.com/xianxincoder/xianxin-plugin",
      isV3: true,
      isV2: false,
      description: "提供B站动态推送功能",
      icon: "mdi:stove",
      iconColor: "#d19f56",
    },
    configInfo: {
      schemas: [
        group("推送设置"),
        select("bilibili.pushStatus", "推送开关", 1, pushStatus, "关闭后定时任务不再执行"),
        field(
          "bilibili.pushTime",
          "定时推送",
          0,
          "点右侧按钮可视化选择时间；支持 node-schedule 的 5/6 段表达式",
          "EasyCron",
          { placeholder: "请输入或选择Cron表达式" },
        ),
        select(
          "bilibili.pushMsgMode",
          "推送形式",
          1,
          [
            [1, "图片卡片"],
            [0, "纯文字"],
          ],
          "图片卡片按动态页样式出图，纯文字更省流量",
        ),
        select(
          "bilibili.pushTransmit",
          "转发动态",
          1,
          pushStatus,
          "关闭后不推送转发类动态",
        ),
        select(
          "bilibili.pushPermission",
          "订阅权限",
          0,
          [
            [0, "仅主人"],
            [1, "群主/管理员也可"],
          ],
          "控制群内 #订阅 / #取消订阅 / #推送列表 的使用权限",
        ),
        number(
          "bilibili.pushPicCountLimit",
          "图片数上限",
          3,
          1,
          9,
          "一条动态最多取几张图",
        ),
        number(
          "bilibili.pushContentLenLimit",
          "字数上限",
          100,
          10,
          2000,
          "文字模式与卡片正文的截断字数",
        ),
        number(
          "bilibili.pushContentLineLimit",
          "行数上限",
          5,
          1,
          30,
          "卡片正文最多保留几行",
        ),
        flag("bilibili.pushTaskLog", "定时任务日志", "在执行日志里留下推送任务的记录"),
        field(
          "bilibili.banWords",
          "屏蔽词",
          [],
          "动态内容命中任意一条就不推送，回车添加",
          "GTags",
          { allowAdd: true, allowDel: true },
        ),
      ],
      getConfigData() {
        const bilibili = xxCfg.getConfig("bilibili", "set") || {};

        return {
          bilibili: {
            ...bilibili,
            banWords: Array.isArray(bilibili.banWords) ? bilibili.banWords : [],
          },
        };
      },
      setConfigData(data, { Result }) {
        const bilibiliSetData = xxCfg.getConfig("bilibili", "set") || {};
        const setedData = {};
        /** 表单值可能是嵌套对象，也可能被摊平成带点的键，两种都取一次 */
        const readField = (key) => {
          if (Object.hasOwn(data, key)) return data[key];

          return String(key)
            .split(".")
            .reduce(
              (obj, part) =>
                obj && typeof obj === "object" && Object.hasOwn(obj, part)
                  ? obj[part]
                  : undefined,
              data,
            );
        };

        for (let key of Object.keys(bilibiliSetData)) {
          if (typeof readField(`bilibili.${key}`) !== "undefined") {
            setedData[key] = readField(`bilibili.${key}`);
          }
        }

        const banWords = readField("bilibili.banWords");

        if (Array.isArray(banWords)) {
          setedData.banWords = banWords;
        }

        let pushTime = setedData.pushTime;

        if (Array.isArray(pushTime)) {
          setedData.pushTime = pushTime[0] || "";
        } else if (typeof pushTime === "string") {
          setedData.pushTime = pushTime.trim();
        }

        const newSetData = {
          ...bilibiliSetData,
          ...setedData,
        };

        xxCfg.saveSet("bilibili", "set", "config", newSetData);
        xxCfg.config["bilibili.set"] = newSetData;

        return Result.ok({}, "保存成功~");
      },
    },
  };
}
