set -euo pipefail
P="deployments[?status=='PRIMARY'].id"
ID=$(aws ecs update-service \
  --cluster shop --service coupon-api \
  --task-definition "$TASK" \
  --query "service.$P" --output text)
aws ecs wait services-stable \
  --cluster shop --services coupon-api
NOW=$(aws ecs describe-services \
  --cluster shop --services coupon-api \
  --query "services[0].$P" --output text)
if [ "$NOW" != "$ID" ]; then
  echo "내가 시작한 배포가 아님: $NOW"
  exit 1
fi
