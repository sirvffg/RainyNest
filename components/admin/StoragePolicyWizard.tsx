// components/admin/StoragePolicyWizard.tsx — 存储策略新建 / 编辑向导
// 新建时先选后端类型（本地 / 阿里云 OSS / 腾讯云 COS / 华为云 OBS / 雨云对象存储 / 插件提供者），
// 再按该后端声明的字段渲染表单；编辑时后端不可改，只改名称、上限与配置。
// 后端字段声明来自 GET /api/console/storage-policies（drivers），凭据由服务端脱敏返回。
'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Cloud, HardDrive, Loader2, Plug, Plus, Zap } from 'lucide-react';
import Select from '@/components/admin/Select';
import { api } from '@/components/admin/utils';
import type { StorageDriverField } from '@/lib/upload/providers/types';

interface DriverMeta {
  key: string;
  label: string;
  description: string;
  fields: StorageDriverField[];
}

interface PluginProviderMeta {
  name: string;
  label?: string;
  description?: string;
  fields?: StorageDriverField[];
  pluginSlug: string;
}

export interface StoragePolicySeed {
  id: string;
  provider: string;
  displayName: string;
  maxSize: number;
  /** 优先级：数字越小越优先，未指定存储库时按它排序 */
  priority?: number;
  config?: Record<string, string>;
}

export interface StoragePolicyWizardProps {
  /** 传入表示编辑该策略，不传表示新建 */
  policy?: StoragePolicySeed | null;
  onCancel: () => void;
  /** 保存成功后调用：由调用方刷新列表并提示 */
  onSaved: () => void | Promise<void>;
  /** 设置页内嵌用的紧凑外观 */
  compact?: boolean;
}

/** 按字段默认值生成初始配置；已保存的空字符串不覆盖默认值（旧策略没有该项时用默认） */
function seedConfig(fields: StorageDriverField[], base?: Record<string, string>): Record<string, string> {
  const seeded: Record<string, string> = {};
  for (const field of fields) {
    if (field.defaultValue) seeded[field.key] = field.defaultValue;
  }
  for (const [key, value] of Object.entries(base ?? {})) {
    if (value) seeded[key] = value;
  }
  return seeded;
}

export default function StoragePolicyWizard({
  policy,
  onCancel,
  onSaved,
  compact = false,
}: StoragePolicyWizardProps) {
  const editMode = Boolean(policy);
  const [drivers, setDrivers] = useState<DriverMeta[]>([]);
  const [plugins, setPlugins] = useState<PluginProviderMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<'choose' | 'form'>(editMode ? 'form' : 'choose');
  const [provider, setProvider] = useState(policy?.provider ?? '');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [displayName, setDisplayName] = useState(policy?.displayName ?? '');
  const [maxSize, setMaxSize] = useState(
    policy && policy.maxSize > 0 ? String(Math.round(policy.maxSize / 1024 / 1024)) : ''
  );
  // 优先级：不填按 0 入库（数字越小越优先，0 最高）
  const [priority, setPriority] = useState(
    policy && typeof policy.priority === 'number' ? String(policy.priority) : ''
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  /** 测试连接结果：真实上传一张小图再删除 */
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState('');

  /** 后端字段与插件提供者清单：只拉一次 */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await api<{ drivers?: DriverMeta[]; providers?: PluginProviderMeta[] }>(
          '/api/console/storage-policies'
        );
        if (!alive) return;
        const list = Array.isArray(data.drivers) ? data.drivers : [];
        const pluginList = Array.isArray(data.providers) ? data.providers : [];
        setDrivers(list);
        setPlugins(pluginList);
        if (editMode && policy) {
          const fields =
            list.find((item) => item.key === policy.provider)?.fields ??
            pluginList.find((item) => item.name === policy.provider)?.fields ??
            [];
          setConfig(seedConfig(fields, policy.config));
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : '读取存储后端失败');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [editMode, policy]);

  const activeDriver = useMemo(
    () => drivers.find((item) => item.key === provider) ?? null,
    [drivers, provider]
  );
  const activePlugin = useMemo(
    () => plugins.find((item) => item.name === provider) ?? null,
    [plugins, provider]
  );
  /** 当前后端可渲染的配置字段：内置驱动取自身声明，插件提供者取插件声明的字段 */
  const activeFields = activeDriver?.fields ?? activePlugin?.fields ?? [];
  /** 本地策略表单按 Halo 的顺序排：显示名称 → 存储位置 → 单文件大小 → 文件类型 → 命名 */
  const haloLocal = provider === 'local';

  /** 选择后端类型：按字段声明（内置驱动或插件类型）的默认值初始化配置 */
  function chooseProvider(key: string) {
    const driver = drivers.find((item) => item.key === key) ?? null;
    const plugin = plugins.find((item) => item.name === key) ?? null;
    const fields = driver?.fields ?? plugin?.fields ?? [];
    setProvider(key);
    setConfig(seedConfig(fields));
    setStep('form');
    setError('');
    setTestResult(null);
  }

  function providerLabel(key: string): string {
    if (key === 'local') return '本地存储';
    const driver = drivers.find((item) => item.key === key);
    if (driver) return driver.label;
    const plugin = plugins.find((item) => item.name === key);
    return plugin ? `${plugin.label || plugin.name}（${plugin.pluginSlug}）` : key;
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const mb = Number(maxSize) || 0;
      const priorityNumber = Math.max(0, Math.min(1000, Math.round(Number(priority) || 0)));
      const payload: Record<string, unknown> = {
        displayName: displayName.trim() || undefined,
        maxSize: mb > 0 ? Math.round(mb * 1024 * 1024) : 0,
        priority: priorityNumber,
        config,
      };
      if (editMode && policy) payload.id = policy.id;
      else payload.provider = provider;
      await api('/api/console/storage-policies', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存存储库失败');
    } finally {
      setSaving(false);
    }
  }

  /** 测试连接：真实上传 1x1 PNG 再删除，验证凭据、Endpoint 与读写权限 */
  async function handleTest() {
    if (testing || saving || !provider) return;
    setTesting(true);
    setTestResult(null);
    setError('');
    try {
      const data = await api<{ ok?: boolean; message?: string; latencyMs?: number }>(
        '/api/console/storage-policies/test',
        {
          method: 'POST',
          body: JSON.stringify({ id: policy?.id, provider, config }),
        }
      );
      setTestResult({ ok: data.ok !== false, message: data.message || '连接正常' });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : '连接失败' });
    } finally {
      setTesting(false);
    }
  }

  const inputClass =
    'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-fg-muted/60 focus:border-primary focus:ring-2 focus:ring-primary/20';

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-fg-muted">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载存储后端
      </div>
    );
  }

  if (step === 'choose') {
    return (
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">选择要接入的存储后端 云端使用各家原生签名直传 本地可自定义子目录</p>
        <div className={`grid gap-3 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2'}`}>
          {drivers.map((driver) => (
            <button
              key={driver.key}
              type="button"
              onClick={() => chooseProvider(driver.key)}
              className="group flex items-start gap-3 rounded-lg border border-line bg-bg p-3.5 text-left transition-all duration-200 hover:border-primary hover:shadow-sm active:scale-[0.98]"
            >
              <span className="mt-0.5 rounded-lg bg-bg-secondary p-2 text-fg-muted transition-colors group-hover:text-primary">
                {driver.key === 'local' ? (
                  <HardDrive className="h-4 w-4" />
                ) : (
                  <Cloud className="h-4 w-4" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{driver.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-fg-muted">
                  {driver.description}
                </span>
              </span>
            </button>
          ))}
          {plugins.map((plugin) => (
            <button
              key={plugin.name}
              type="button"
              onClick={() => chooseProvider(plugin.name)}
              className="group flex items-start gap-3 rounded-lg border border-line bg-bg p-3.5 text-left transition-all duration-200 hover:border-primary hover:shadow-sm active:scale-[0.98]"
            >
              <span className="mt-0.5 rounded-lg bg-bg-secondary p-2 text-fg-muted transition-colors group-hover:text-primary">
                <Plug className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{plugin.label || plugin.name}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-fg-muted">
                  {plugin.description || `插件存储库类型 · ${plugin.pluginSlug}`}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
          >
            取消
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bg-secondary px-3 py-2">
        <span className="text-sm">
          后端类型
          <span className="ml-2 font-medium">{providerLabel(provider)}</span>
        </span>
        {!editMode && (
          <button
            type="button"
            onClick={() => {
              setStep('choose');
              setError('');
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-fg-muted transition-all duration-200 hover:bg-bg hover:text-primary active:scale-95"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            重新选择
          </button>
        )}
      </div>

      {haloLocal && (
        <div className="space-y-1.5">
          <label className="text-sm text-fg-muted">显示名称</label>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="可留空 默认用后端名称"
            className={inputClass}
          />
        </div>
      )}

      {activeFields.map((field) => {
        // 随机文件名长度只在「随机字符串」方式下需要
        if (
          haloLocal &&
          field.key === 'randomLength' &&
          (config.renameMethod ?? 'RANDOM') !== 'RANDOM'
        ) {
          return null;
        }
        const fieldNode = (
        <div key={field.key} className="space-y-1.5">
          <label className="flex items-center gap-1 text-sm text-fg-muted">
            {field.label}
            {field.required ? (
              <span className="text-red-500">*</span>
            ) : (
              <span className="text-[11px] text-fg-muted/70">可选</span>
            )}
          </label>
          {field.type === 'select' ? (
            <Select
              value={config[field.key] ?? field.defaultValue ?? ''}
              onChange={(value) => {
                setConfig((form) => ({ ...form, [field.key]: value }));
                setTestResult(null);
              }}
              options={field.options ?? []}
              ariaLabel={field.label}
              className="w-full"
            />
          ) : field.type === 'multiselect' ? (
            <div className="flex flex-wrap gap-1.5">
              {(field.options ?? []).map((option) => {
                const selected = (config[field.key] ?? field.defaultValue ?? '')
                  .split(',')
                  .map((item) => item.trim())
                  .filter(Boolean)
                  .includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      const current = (config[field.key] ?? field.defaultValue ?? '')
                        .split(',')
                        .map((item) => item.trim())
                        .filter(Boolean);
                      let next: string[];
                      if (option.value === 'ALL') {
                        next = selected ? [] : ['ALL'];
                      } else {
                        const rest = current.filter(
                          (item) => item !== 'ALL' && item !== option.value
                        );
                        next = selected ? rest : [...rest, option.value];
                      }
                      setConfig((form) => ({ ...form, [field.key]: next.join(',') }));
                      setTestResult(null);
                    }}
                    className={`rounded border px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      selected
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-line text-fg-muted hover:border-primary/60 hover:text-primary'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              type={
                field.type === 'password' || field.secret
                  ? 'password'
                  : field.type === 'number'
                    ? 'number'
                    : 'text'
              }
              value={config[field.key] ?? ''}
              onChange={(e) => {
                setConfig((form) => ({ ...form, [field.key]: e.target.value }));
                setTestResult(null);
              }}
              placeholder={
                editMode && field.secret ? '留空则保留原值' : field.placeholder
              }
              autoComplete="off"
              className={inputClass}
            />
          )}
          {field.help && <p className="text-xs leading-relaxed text-fg-muted">{field.help}</p>}
        </div>
        );
        // Halo 顺序：存储位置之后紧接「最大单文件大小」
        if (haloLocal && field.key === 'monthFolder') {
          return (
            <Fragment key={field.key}>
              {fieldNode}
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">单文件上限（MB）</label>
                <input
                  value={maxSize}
                  onChange={(e) => setMaxSize(e.target.value)}
                  placeholder="0 表示不限 沿用全局上限"
                  type="number"
                  min={0}
                  className={inputClass}
                />
              </div>
            </Fragment>
          );
        }
        return fieldNode;
      })}

      {!haloLocal && (
        <>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">显示名称</label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="可留空 默认用后端名称"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">单文件上限（MB）</label>
            <input
              value={maxSize}
              onChange={(e) => setMaxSize(e.target.value)}
              placeholder="0 表示不限 沿用全局上限"
              type="number"
              min={0}
              className={inputClass}
            />
          </div>
        </>
      )}

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">优先级</label>
        <input
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          placeholder="0 最高 数值越小越优先"
          type="number"
          min={0}
          max={1000}
          className={inputClass}
        />
        <p className="text-xs leading-relaxed text-fg-muted">
          优先级数字越小越优先 0 为最高；上传没指定存储库 也没设置默认库与场景存储库时 按优先级从小到大选一条落盘
        </p>
      </div>

      {error && <p className="text-xs leading-relaxed text-red-500">{error}</p>}
      {testResult && (
        <p
          className={`text-xs leading-relaxed ${testResult.ok ? 'text-emerald-600' : 'text-red-500'}`}
        >
          {testResult.ok ? '连接正常：' : '连接失败：'}
          {testResult.message}
        </p>
      )}

      {!editMode && (
        <p className="text-xs leading-relaxed text-fg-muted">
          上传只写入所选存储库（未选时用后台默认存储库） 目标后端失败会直接报错 不会自动换到其它后端
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing || saving || !provider}
          className="inline-flex items-center gap-1.5 rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
          测试连接
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving || testing}
            className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:opacity-60"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || testing}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            {editMode ? '保存修改' : '创建存储库'}
          </button>
        </div>
      </div>
    </div>
  );
}
