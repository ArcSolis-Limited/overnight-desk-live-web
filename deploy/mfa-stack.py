import json
from pathlib import Path

resources = {}
def add(name, kind, **props):
    resources[name] = dict(Type='AWS::'+kind, Properties=props)
    return {'Ref': name}

role = add('Role','IAM::Role',AssumeRolePolicyDocument=dict(Version='2012-10-17',Statement=[
    dict(Effect='Allow',Principal={'Service':'lambda.amazonaws.com'},Action='sts:AssumeRole')]),
    ManagedPolicyArns=['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],
    Policies=[dict(PolicyName='MfaPolicy',PolicyDocument=dict(Version='2012-10-17',Statement=[
        dict(Effect='Allow',Action=['cognito-idp:GetUserPoolMfaConfig','cognito-idp:SetUserPoolMfaConfig',
        'cognito-idp:AdminListGroupsForUser'],Resource={'Fn::Sub':'arn:aws:cognito-idp:${AWS::Region}:${AWS::AccountId}:userpool/${Pool}'})]))])
fn = add('Handler','Lambda::Function',Runtime='python3.13',Handler='index.handler',Timeout=15,
    Role={'Fn::GetAtt':['Role','Arn']},Environment={'Variables':{'POOL':{'Ref':'Pool'},'CLIENT':{'Ref':'Client'}}},
    Code={'ZipFile':Path(__file__).with_name('mfa.py').read_text()})
api={'Ref':'Api'}
add('Invoke','Lambda::Permission',FunctionName=fn,Principal='apigateway.amazonaws.com',
    Action='lambda:InvokeFunction',SourceArn={'Fn::Sub':'arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*/*/mfa'})
add('Integration','ApiGatewayV2::Integration',ApiId=api,IntegrationUri={'Fn::GetAtt':['Handler','Arn']},
    IntegrationType='AWS_PROXY',PayloadFormatVersion='2.0')
for verb in ['GET','POST']:
    add(verb+'Mfa','ApiGatewayV2::Route',ApiId=api,RouteKey=verb+' /mfa',AuthorizationType='JWT',
        AuthorizerId={'Ref':'Auth'},Target={'Fn::Sub':'integrations/${Integration}'})
print(json.dumps(dict(Parameters={k:{'Type':'String'} for k in ['Api','Auth','Pool','Client']},Resources=resources)))
