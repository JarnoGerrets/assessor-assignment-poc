targetScope = 'resourceGroup'

@minLength(6)
@maxLength(50)
@description('Name of an existing Service Bus namespace with topic support in this resource group.')
param namespaceName string

resource serviceBus 'Microsoft.ServiceBus/namespaces@2024-01-01' existing = {
  name: namespaceName
}

var routes = [
  { topic: 'student-events', subscription: 'assignment-service' }
  { topic: 'assessor-events', subscription: 'assignment-service' }
  { topic: 'assignment-events', subscription: 'assessment-consumer' }
  { topic: 'assignment-feedback', subscription: 'assignment-service' }
]

resource topics 'Microsoft.ServiceBus/namespaces/topics@2024-01-01' = [for route in routes: {
  name: route.topic
  parent: serviceBus
  properties: {
    defaultMessageTimeToLive: 'PT1H'
    requiresDuplicateDetection: false
  }
}]

resource subscriptions 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2024-01-01' = [for (route, index) in routes: {
  name: route.subscription
  parent: topics[index]
  properties: {
    defaultMessageTimeToLive: 'PT1H'
    lockDuration: 'PT1M'
    maxDeliveryCount: 5
    requiresSession: false
    deadLetteringOnMessageExpiration: false
  }
}]
