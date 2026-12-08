import { defineBackend } from '@aws-amplify/backend'
import { aws_dynamodb } from 'aws-cdk-lib'
import { auth } from './auth/resource'
import { data } from './data/resource'

const backend = defineBackend({ auth, data })
const pool = backend.auth.resources.cfnResources.cfnUserPool
pool.adminCreateUserConfig = { allowAdminCreateUserOnly: true }

const statusStack = backend.createStack('LiveStatusSource')
const table = aws_dynamodb.Table.fromTableName(statusStack, 'WorkerStatus', 'overnight-desk-live-status')
backend.data.addDynamoDbDataSource('WorkerStatus', table)
