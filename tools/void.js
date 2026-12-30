// void 领域工具：作废/取消作废单据。

import { errorsMessage } from '../core/wording.js';
import { unvoidVoucher, voidVoucher } from '../core/void.js';
import { formatYuan } from '../core/money.js';
import * as shared from './shared.js';

const { openStore, textOutput } = shared;

function summary(voucher) {
  const parts = [`${voucher.date} · ${voucher.type} · ${voucher.id}`];
  if (voucher.memo) parts.push(voucher.memo);
  for (const entry of voucher.entries || []) {
    if (entry.target !== 'category') continue;
    parts.push(`${entry.name} ${formatYuan(entry.amountCents)}`);
  }
  return parts.join(' · ');
}

export const voidTools = [
  {
    name: 'whale_void',
    description:
      '作废或恢复单据。用户说「删掉这笔 / 撤销这笔 / 记错了」时用它；账本不做物理删除，只有作废。默认 action=void，把单据标记作废，余额/报表/引用检查都跳过它；action=unvoid 恢复，恢复前会检查账户/类别是否还在，并提示是否已有重复单。只有 expense/income 可作废；系统单据请走对应修改入口。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['void', 'unvoid'] },
        voucherId: { type: 'string', description: '单据号' },
        reason: { type: 'string', description: '作废原因，可选' },
        confirmUnvoid: { type: 'boolean', description: '已有同日期/同类别/同金额的有效单时，确认恢复' },
      },
      required: ['action', 'voucherId'],
      additionalProperties: false,
    },
    output: textOutput(),
    async execute(args, exec) {
      const store = await openStore(exec);
      try {
        if (args.action === 'void') {
          const result = voidVoucher(store, args.voucherId, { reason: args.reason });
          if (!result.ok) return { text: errorsMessage(result.errors), error: true };
          return {
            text: result.already
              ? `这张单已经作废了～${summary(result.voucher)}`
              : `作废好了～${summary(result.voucher)}\n  余额、报表和引用检查都会跳过这张单；要恢复说「恢复这张单」。`,
            voucherId: result.voucher.id,
          };
        }
        if (args.action === 'unvoid') {
          const result = unvoidVoucher(store, args.voucherId, { confirmUnvoid: args.confirmUnvoid });
          if (!result.ok) {
            if (result.needsConfirm) {
              return {
                text: [
                  result.errors[0].message,
                  ...result.similar.map((voucher) => `  ${voucher.id} · ${summary(voucher)}`),
                  '如果确认要恢复，告诉我「确认恢复」。',
                ].join('\n'),
              };
            }
            return { text: errorsMessage(result.errors), error: true };
          }
          return {
            text: result.already
              ? `这张单本来就没作废～${summary(result.voucher)}`
              : `恢复好了～${summary(result.voucher)}\n  余额、报表和引用检查会重新算上这张单。`,
            voucherId: result.voucher.id,
          };
        }
      } catch (error) {
        return { text: `鲸鲸出错了：${error.message}`, error: true };
      }
      return { text: `不认识的作废操作：${args.action}`, error: true };
    },
  },
];
