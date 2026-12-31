-- 微信分享调试模式：开启后 wx.config({debug:true}) 在微信内弹层显示校验结果
ALTER TABLE "SiteSetting" ADD COLUMN "wechatShareDebugMode" BOOLEAN NOT NULL DEFAULT false;
