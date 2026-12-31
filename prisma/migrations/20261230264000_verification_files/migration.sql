-- 根目录文件验证：后台配置文件名与内容，前台按文件名直接返回（Google / 百度 / 必应 / Yandex 的 HTML 文件验证）
ALTER TABLE "SiteSetting" ADD COLUMN "siteVerificationFiles" TEXT;
