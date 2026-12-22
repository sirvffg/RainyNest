// worker 进程专用的 server-only 空实现：
// 该模块只在 Next 构建中用于阻止客户端误引用服务端代码，
// 独立 worker 不经过 Next 编译，这里提供空模块让 tsx 能正常解析。
export {};
