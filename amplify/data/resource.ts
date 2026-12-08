import { a, defineData, type ClientSchema } from '@aws-amplify/backend'

const schema = a.schema({
  robinhoodStatus: a.query().returns(a.string())
    .authorization(allow => [allow.group('DeskOperators')])
    .handler(a.handler.custom({ dataSource: 'WorkerStatus', entry: './robinhood-status.js' }))
})

export type Schema = ClientSchema<typeof schema>

export const data = defineData({ schema, authorizationModes: { defaultAuthorizationMode: 'userPool' } })
