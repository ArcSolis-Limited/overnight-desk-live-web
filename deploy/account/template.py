import json
from pathlib import Path
resources={}
def add(name,kind,**props):
    resources[name]=dict(Type='AWS::'+kind,Properties=props)
    return {'Ref':name}
def sub(value):return {'Fn::Sub':value}
def arn(name):return {'Fn::GetAtt':[name,'Arn']}
params={k:{'Type':'String'} for k in ['Api','Auth','Desk','Status','Pool','Client']}
bucket=add('Storage','S3::Bucket',BucketEncryption={'ServerSideEncryptionConfiguration':[{'ServerSideEncryptionByDefault':{'SSEAlgorithm':'AES256'}}]},PublicAccessBlockConfiguration=dict(BlockPublicAcls=True,BlockPublicPolicy=True,IgnorePublicAcls=True,RestrictPublicBuckets=True),OwnershipControls={'Rules':[{'ObjectOwnership':'BucketOwnerEnforced'}]})
resources['Storage'].update(DeletionPolicy='Retain',UpdateReplacePolicy='Retain')
def rule(actions,*paths):return dict(Effect='Allow',Action=actions,Resource=[sub(path) for path in paths])
s3='arn:aws:s3:::${Storage}'
db='arn:aws:dynamodb:${AWS::Region}:${AWS::AccountId}:table/'
role=add('Role','IAM::Role',AssumeRolePolicyDocument=dict(Version='2012-10-17',Statement=[dict(Effect='Allow',Principal={'Service':'lambda.amazonaws.com'},Action='sts:AssumeRole')]),ManagedPolicyArns=['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],Policies=[dict(PolicyName='AccountData',PolicyDocument=dict(Version='2012-10-17',Statement=[
rule(['s3:GetObject','s3:PutObject'],s3+'/profiles/*',s3+'/keys/*',s3+'/indexes/*'),rule('s3:DeleteObject',s3+'/keys/*',s3+'/indexes/*'),rule('s3:PutObject',s3+'/logs/*'),rule('s3:ListBucket',s3),rule('dynamodb:Query',db+'${Desk}'),rule('dynamodb:GetItem',db+'${Status}'),rule('cognito-idp:AdminGetUser','arn:aws:cognito-idp:${AWS::Region}:${AWS::AccountId}:userpool/${Pool}')]))])
ws=add('Socket','ApiGatewayV2::Api',Name='overnight-account',ProtocolType='WEBSOCKET',RouteSelectionExpression='$request.body.action')
socket=sub('wss://${Socket}.execute-api.${AWS::Region}.amazonaws.com/live')
env={k.upper():{'Ref':k} for k in ['Desk','Status','Pool','Client']}
fn=add('Handler','Lambda::Function',Runtime='nodejs22.x',Handler='index.handler',Timeout=25,MemorySize=256,Role=arn('Role'),Environment={'Variables':dict(env,BUCKET=bucket,SOCKET=socket)},Code={'ZipFile':Path(__file__).with_name('index.cjs').read_text()})
def permit(name,service,source):add(name,'Lambda::Permission',FunctionName=fn,Principal=service+'.amazonaws.com',Action='lambda:InvokeFunction',SourceArn=source)
schedule=add('Archive','Events::Rule',ScheduleExpression='rate(1 minute)',Targets=[dict(Id='Archive',Arn=arn('Handler'))])
permit('SchedulePermission','events',arn('Archive'))
for name in ['Socket','Api']:
    api={'Ref':name}
    permit(name+'Permission','apigateway',sub('arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${'+name+'}/*'))
    props=dict(IntegrationUri=arn('Handler'),PayloadFormatVersion='2.0') if name=='Api' else dict(IntegrationMethod='POST',IntegrationUri=sub('arn:aws:apigateway:${AWS::Region}:lambda:path/2015-03-31/functions/${Handler.Arn}/invocations'))
    integration=add(name+'Integration','ApiGatewayV2::Integration',ApiId=api,IntegrationType='AWS_PROXY',**props)
    target=sub('integrations/${'+name+'Integration}')
    if name=='Socket':
        route=add('Messages','ApiGatewayV2::Route',ApiId=ws,RouteKey='$default',Target=target,RouteResponseSelectionExpression='$default')
        add('Response','ApiGatewayV2::RouteResponse',ApiId=ws,RouteId=route,RouteResponseKey='$default')
        add('Live','ApiGatewayV2::Stage',ApiId=ws,AutoDeploy=True,StageName='live',DefaultRouteSettings=dict(ThrottlingBurstLimit=15,ThrottlingRateLimit=5))
        resources['Live']['DependsOn']='Response'
    else:
        for verb in ['GET','POST']:
            add(verb+'Account','ApiGatewayV2::Route',ApiId=api,RouteKey=verb+' /account',AuthorizationType='JWT',AuthorizerId={'Ref':'Auth'},Target=target)
        add('Portfolio','ApiGatewayV2::Route',ApiId=api,RouteKey='GET /v1/portfolio',AuthorizationType='NONE',Target=target)
print(json.dumps(dict(Parameters=params,Resources=resources,Outputs={'SocketUrl':{'Value':socket},'Bucket':{'Value':bucket}})))
