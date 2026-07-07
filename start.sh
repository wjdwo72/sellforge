#!/bin/bash
# 한 번의 명령으로 설치 + .env 확인 + 서버 실행
set -e
cd "$(dirname "$0")"

echo "📦 패키지 설치 중..."
npm install

if [ ! -f .env ]; then
  cp .env.example .env
  echo ""
  echo "⚠️  .env 파일을 새로 만들었습니다. 아래 파일을 열어 API 키를 입력한 뒤"
  echo "   이 스크립트를 다시 실행해주세요:"
  echo "   $(pwd)/.env"
  echo ""
  exit 0
fi

if grep -q "여기에_" .env; then
  echo ""
  echo "⚠️  .env 파일에 아직 실제 API 키가 입력되지 않았습니다."
  echo "   다음 파일을 열어 '여기에_...' 부분을 실제 키 값으로 바꿔주세요:"
  echo "   $(pwd)/.env"
  echo ""
  exit 0
fi

echo "🚀 서버 실행 중... (http://localhost:3787)"
npm start
