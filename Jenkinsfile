// =============================================================================
// Jenkinsfile — PIPELINE TƯƠNG ĐƯƠNG bản GitHub Actions (.github/workflows/ci-cd.yml)
// Dùng để SO SÁNH. Chạy được trên Jenkins tự host có Docker (agent `any`).
//
// Khác biệt chính so với GitHub Actions:
//   - Phải TỰ cài & vận hành server Jenkins (+ plugin: Pipeline, Git, GitHub,
//     Credentials Binding, Docker Pipeline, JUnit).
//   - Trigger: cấu hình GitHub webhook -> http://<jenkins>/github-webhook/
//   - Secret lưu trong Jenkins Credentials (không nằm trong repo).
//   - Duyệt tay production bằng step `input` (có sẵn, miễn phí).
//
// Credentials cần tạo (Manage Jenkins ▸ Credentials):
//   ghcr-creds    Username/Password: GitHub username + PAT (scope write:packages)
//   vm-ssh-key    SSH Username with private key (username = VM_USER)
//   app-env-file  Secret file: file .env
//   kafka-ca      Secret file: certs/ca.pem
// =============================================================================
pipeline {
  agent any

  triggers { githubPush() }

  options {
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
    timeout(time: 45, unit: 'MINUTES')
  }

  environment {
    REGISTRY    = 'ghcr.io'
    IMAGE_REPO  = 'ghcr.io/phamkimtung/lucky-wizard'
    TRIVY_IMAGE = 'aquasec/trivy:0.69.3'
    VM_HOST     = 'YOUR_VM_IP'          // TODO: thay bằng IP VM
    SERVICES    = 'auth-service evaluate-service registration-service sync-service'
  }

  stages {
    stage('1. Build') {
      steps {
        script {
          env.IMAGE_TAG = "sha-${env.GIT_COMMIT.take(7)}"
          env.IMAGE     = "${env.IMAGE_REPO}:${env.IMAGE_TAG}"
        }
        // Dùng container node để không phải cài Node trên máy Jenkins
        sh '''
          docker run --rm -v "$PWD":/w -w /w -e SERVICES="$SERVICES" node:20-alpine sh -c '
            npm ci --no-audit --no-fund &&
            for s in $SERVICES; do npm ci --prefix "$s" --no-audit --no-fund; done &&
            find . -name "*.js" -not -path "*/node_modules/*" -exec node --check {} \\;'
        '''
        sh 'docker build -f docker/Dockerfile -t "$IMAGE" .'
      }
    }

    stage('2. Test') {
      steps {
        sh '''
          docker run --rm -v "$PWD":/w -w /w node:20-alpine \
            node --test --test-reporter=spec --test-reporter-destination=stdout \
                 --test-reporter=junit --test-reporter-destination=junit.xml \
                 auth-service/tests evaluate-service/tests registration-service/tests \
                 sync-service/tests shared/tests scripts/tests
          test "$(docker run --rm "$IMAGE" id -u)" != "0"
        '''
      }
      post { always { junit allowEmptyResults: true, testResults: 'junit.xml' } }
    }

    stage('3. Security Scan') {
      parallel {
        stage('npm audit') {
          steps {
            sh '''
              docker run --rm -v "$PWD":/w -w /w -e SERVICES="$SERVICES" node:20-alpine sh -c '
                for d in . $SERVICES; do (cd "$d" && npm audit --omit=dev --audit-level=high) || exit 1; done'
            '''
          }
        }
        stage('Trivy image') {
          steps {
            sh '''
              docker run --rm -v /var/run/docker.sock:/var/run/docker.sock "$TRIVY_IMAGE" \
                image --scanners vuln --severity HIGH,CRITICAL --exit-code 0 "$IMAGE"
              docker run --rm -v /var/run/docker.sock:/var/run/docker.sock "$TRIVY_IMAGE" \
                image --scanners vuln --severity CRITICAL --ignore-unfixed --exit-code 1 "$IMAGE"
            '''
          }
        }
      }
    }

    stage('4. Push image') {
      when { branch 'main' }
      steps {
        withCredentials([usernamePassword(credentialsId: 'ghcr-creds',
                         usernameVariable: 'REG_USER', passwordVariable: 'REG_TOKEN')]) {
          sh '''
            echo "$REG_TOKEN" | docker login "$REGISTRY" -u "$REG_USER" --password-stdin
            docker push "$IMAGE"
            docker tag "$IMAGE" "$IMAGE_REPO:latest" && docker push "$IMAGE_REPO:latest"
            docker logout "$REGISTRY"
          '''
        }
      }
    }

    // Continuous Deployment: tự động
    stage('5. Deploy staging') {
      when { branch 'main' }
      steps { deployTo('staging', '8080') }
    }

    // Continuous Delivery: chờ người duyệt
    stage('6. Deploy production') {
      when { branch 'main' }
      steps {
        timeout(time: 1, unit: 'HOURS') {
          input message: "Deploy ${env.IMAGE_TAG} lên PRODUCTION?", ok: 'Deploy'
        }
        deployTo('production', '80')
      }
    }
  }

  post {
    always { sh 'docker image rm "$IMAGE" || true' }
  }
}

// Dùng chung script deploy với GitHub Actions / GitLab CI
def deployTo(String envName, String port) {
  withCredentials([
    sshUserPrivateKey(credentialsId: 'vm-ssh-key', keyFileVariable: 'KEY_FILE', usernameVariable: 'VM_USER'),
    file(credentialsId: 'app-env-file', variable: 'ENV_FILE_PATH'),
    file(credentialsId: 'kafka-ca', variable: 'CA_FILE_PATH'),
    usernamePassword(credentialsId: 'ghcr-creds', usernameVariable: 'REGISTRY_USER', passwordVariable: 'REGISTRY_TOKEN')
  ]) {
    withEnv(["DEPLOY_ENV=${envName}", "APP_PORT=${port}"]) {
      sh '''
        export VM_SSH_KEY="$(cat "$KEY_FILE")"
        export APP_ENV_FILE="$(cat "$ENV_FILE_PATH")"
        export KAFKA_CA_PEM="$(cat "$CA_FILE_PATH")"
        bash deploy/remote-deploy.sh
        bash deploy/smoke-test.sh "http://$VM_HOST:$APP_PORT"
      '''
    }
  }
}
