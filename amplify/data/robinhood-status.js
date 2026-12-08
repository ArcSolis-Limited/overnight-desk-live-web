import { util } from '@aws-appsync/utils'

export function request() {
  return { operation: 'GetItem', key: util.dynamodb.toMapValues({ id: 'robinhood' }), consistentRead: true }
}

export function response(ctx) {
  if (ctx.error) util.error('Desk snapshot unavailable')
  return ctx.result?.snapshot ?? null
}
