# K-TRADE INSIGHT

GitHub Pages 단독 배포를 위한 정적 프런트엔드 초기 버전입니다.

## 현재 구현 범위
- 국가별 무역 현황 화면
- 산업별 무역 현황 화면
- 산업·국가별 분석 화면
- 페이지 전환, 분석 기준 버튼, 기간/통화 선택 UI
- 데이터 미연동 상태 및 빈 데이터 안내
- 데이터 출처 안내 링크

## 데이터 관련 중요 안내
현재 관세청 OpenAPI와 한국은행 ECOS는 연결되어 있지 않습니다. 실제 수출입 금액, 국가 순위, 산업별 통계, HHI는 표시하지 않습니다. 화면의 `—`와 빈 차트는 데이터가 없다는 뜻이며, 0을 의미하지 않습니다.

산업군은 화면에 분류 예시만 표시합니다. 공식 HS-MTI 매핑 기준을 검증하기 전에는 품목을 산업군에 임의 배정하지 않습니다.

## GitHub Pages 배포
1. 압축을 풀고 `index.html`, `assets/` 폴더를 GitHub 저장소 최상위(root)에 업로드합니다.
2. GitHub 저장소의 **Settings → Pages**로 이동합니다.
3. **Build and deployment**에서 `Deploy from a branch`를 선택합니다.
4. Branch를 `main`, Folder를 `/(root)`로 선택하고 **Save**를 누릅니다.
5. 배포가 완료되면 Pages 화면에 표시되는 URL로 접속합니다.

GitHub Actions를 직접 설정할 필요가 없는 배포 방식입니다.

## 로컬 미리보기
`index.html`을 브라우저에서 직접 열어도 기본 화면을 확인할 수 있습니다. 외부 폰트가 로드되지 않으면 운영체제 기본 글꼴로 표시됩니다.

## 공식 데이터 출처
- 관세청 품목별 국가별 수출입실적 API: https://www.data.go.kr/data/15100475/openapi.do
- 관세청 성질별 국가별 수출입실적 API: https://www.data.go.kr/data/15100476/openapi.do
- 한국은행 ECOS: https://ecos.bok.or.kr/

## 다음 개발 단계
1. 관세청 API의 실제 요청·응답 명세 확인
2. 브라우저 직접 호출 가능 여부 및 CORS 확인
3. GitHub Pages 단독 구조에서 인증키를 안전하게 보호할 수 없다는 제약 검토
4. 공개 가능한 데이터 파일 또는 별도 백엔드 프록시를 통한 데이터 공급 방식 결정
5. 공식 HS-MTI 매핑 기준 검증 및 집계 로직 구현

> 주의: GitHub Pages에 배포되는 JavaScript에는 비밀 API 키를 넣지 마세요. 저장소가 비공개여도 Pages 사이트에 전달되는 클라이언트 코드는 방문자가 확인할 수 있습니다.
