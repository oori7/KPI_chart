# K-TRADE INSIGHT

관세청 국가별·품목별 국가 수출입 통계를 수집해 GitHub Pages 대시보드에서 확인하는 정적 웹 프로젝트입니다.

## 구성

- `index.html`: 대시보드 화면
- `assets/`: 스타일과 화면 동작
- `scripts/collect_customs.py`: 관세청 OpenAPI 수집 스크립트
- `.github/workflows/update-trade-data.yml`: 매일 자동 수집 및 JSON 갱신
- `data/trade-data.json`: 수집 데이터 파일 (첫 수집 전에는 pending 상태)

## GitHub Secrets 설정

저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 다음 항목을 등록합니다.

| Name | Value |
|---|---|
| `CUSTOMS_API_KEY` | 공공데이터포털에서 발급받은 관세청 인증키 |

두 API에 동일한 인증키를 사용하므로 Secret은 하나만 필요합니다. 인증키를 HTML, JavaScript, JSON 또는 저장소 파일에 직접 입력하지 마세요.

## 자동 수집 일정

- 매일 오전 9시(KST) 실행 (`0 0 * * *`, UTC 기준)
- Actions의 `workflow_dispatch`로 수동 실행도 가능
- 최초 실행: 최근 5개 완결 연도와 최근 12개월을 수집
- 이후 실행: 최근 12개월을 다시 수집해 정정·변경분을 반영
- 수집 결과는 `data/trade-data.json`에 저장하고 변경이 있을 때 `main` 브랜치에 자동 커밋

관세청 통계는 월 단위로 현행화됩니다. 따라서 매일 실행하더라도 원천 통계가 매일 새로 발표되는 것은 아닙니다.

## 배포 방법

1. GitHub 저장소의 **Settings → Pages**로 이동합니다.
2. **Build and deployment**에서 `Deploy from a branch`를 선택합니다.
3. Branch를 `main`, Folder를 `/(root)`로 지정하고 저장합니다.
4. Pages가 배포된 뒤 표시되는 주소로 접속합니다.

GitHub Pages는 `data/trade-data.json`을 읽어 대시보드에 표시합니다. Actions가 JSON을 갱신하면 Pages에도 변경된 데이터가 반영됩니다.

## 데이터 해석 원칙

- 실제 API 응답이 없는 수치·순위·국가를 임의로 생성하지 않습니다.
- 국가별 데이터는 관세청 국가별 API 응답을 사용합니다.
- HS 품목별 데이터는 품목별 국가 API 응답을 사용합니다.
- HS Code는 상품 분류이며 산업 분류와 동일하지 않습니다. 공식 HS-MTI 매핑표를 검증하기 전에는 산업군 통계를 생성하지 않고 HS 코드 단위 품목 통계로 구분합니다.
- 수출 금액은 FOB, 수입 금액은 CIF 기준입니다.
- 원천 금액은 USD입니다. 검증된 환율 데이터가 연결되지 않았으므로 KRW 환산은 제공하지 않습니다.
- 국가별 HHI는 해당 기간의 국가별 수출·수입 비중 제곱합으로 계산합니다.

## API 명세 및 출처

1. [관세청 국가별 수출입실적 API (15101612)](https://www.data.go.kr/data/15101612/openapi.do)
   - 국가코드별 월간 수출·수입 금액과 무역수지
   - 요청: `strtYymm`, `endYymm`; `cntyCd`는 선택
   - 엔드포인트: `https://apis.data.go.kr/1220000/nationtrade/getNationtradeList`
2. [관세청 품목별 국가별 수출입실적 API (15100475)](https://www.data.go.kr/data/15100475/openapi.do)
   - 국가 및 HS Code별 월간 수출·수입 금액·중량과 무역수지
   - 요청: `strtYymm`, `endYymm`, `cntyCd`; `hsSgn`은 선택
   - 조회기간은 1년 이내
   - 엔드포인트: `https://apis.data.go.kr/1220000/nitemtrade/getNitemtradeList`
3. [한국은행 ECOS](https://ecos.bok.or.kr/)
   - 본 프로젝트의 환율 데이터는 아직 연결하지 않았습니다.

## 로컬 확인

`index.html`을 브라우저에서 열어 화면을 확인할 수 있습니다. 브라우저의 로컬 파일 보안 정책으로 JSON fetch가 차단될 수 있으므로 데이터 표시 테스트는 GitHub Pages에서 확인하는 것을 권장합니다.

## 첫 실행 확인

1. 저장소의 **Actions** 탭을 엽니다.
2. `Update K-TRADE INSIGHT data` 워크플로를 선택합니다.
3. 첫 수집은 최근 5개 완결 연도 전체를 초기 적재하므로 시간이 걸릴 수 있습니다.
4. 실행 성공 후 `data/trade-data.json`이 갱신되었는지 확인합니다.

오류가 발생하면 Actions 실행 로그의 API 오류 코드와 메시지를 확인하세요. API 키 값 자체를 로그나 이슈에 붙여넣지 마세요.
