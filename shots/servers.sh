#!/usr/bin/env bash
# One Kafka 4 broker, Redis, RabbitMQ and a few containers. All data is made up.
set -euo pipefail
docker run -d --name kafka --network host \
  -e KAFKA_NODE_ID=1 -e KAFKA_PROCESS_ROLES=broker,controller -e CLUSTER_ID=MkU3OEVBNTcwNTJENDM2Qk \
  -e KAFKA_LISTENERS=PLAINTEXT://localhost:9092,CONTROLLER://localhost:29091 \
  -e KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://localhost:9092 \
  -e KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:29091 -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
  -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT \
  -e KAFKA_INTER_BROKER_LISTENER_NAME=PLAINTEXT -e KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0 \
  -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 -e KAFKA_HEAP_OPTS="-Xmx512m -Xms256m" \
  apache/kafka:4.0.0 >/dev/null
docker run -d --name redis -p 6379:6379 redis:7-alpine >/dev/null
docker run -d --name rabbit -p 5672:5672 -p 15672:15672 rabbitmq:4-management-alpine >/dev/null

r() { docker exec -i redis redis-cli "$@"; }
for _ in $(seq 20); do r ping >/dev/null 2>&1 && break; sleep 1; done
for i in $(seq 1 40); do r SET "user:$((i % 9 + 1)):order:$((1000 + i))" "{\"orderId\":12345678901234567890,\"amount\":10000.00,\"customer\":\"Khách $i\"}"; done >/dev/null
for i in $(seq 1 60); do r SET "session:$i" x EX 3600; done >/dev/null
r HSET cart:17 sku-1 2 sku-9 1 >/dev/null

k() { docker exec -i kafka /opt/kafka/bin/"$1" --bootstrap-server localhost:9092 "${@:2}"; }
for _ in $(seq 60); do k kafka-topics.sh --list >/dev/null 2>&1 && break; sleep 2; done
k kafka-topics.sh --create --topic orders --partitions 6 --replication-factor 1
k kafka-topics.sh --create --topic payments --partitions 1 --replication-factor 1
k kafka-topics.sh --create --topic audit-log --partitions 3 --replication-factor 1
# In four rounds, so that times differ between messages.
for round in 0 1 2 3; do
  seq $((round * 50 + 1)) $((round * 50 + 50)) | awk '{print "order-" $1 ":{\"orderId\":" 90071992547409930000+0 ",\"seq\":" $1 ",\"amount\":" $1*1000 ".00,\"status\":\"paid\"}"}' \
    | sed 's/"orderId":[^,]*/"orderId":90071992547409931234/' \
    | k kafka-console-producer.sh --topic orders --property parse.key=true --property key.separator=:
  sleep 1
done

for _ in $(seq 60); do docker exec rabbit rabbitmq-diagnostics -q check_port_connectivity >/dev/null 2>&1 && break; sleep 2; done
docker exec rabbit rabbitmq-plugins list -e -m
q() { curl -sf -u guest:guest -H 'content-type: application/json' -X PUT "http://localhost:15672/api/queues/%2F/$1" -d '{"durable":true}'; }
for _ in $(seq 30); do curl -sf -u guest:guest http://localhost:15672/api/overview >/dev/null && break; sleep 1; done
for n in order.created order.paid order.cancelled email.send sms.send invoice.create report.daily; do q $n; done

docker run -d --name web-frontend -p 8080:80 nginx:alpine >/dev/null
# Created, not started: their port is taken by web-frontend.
docker create --name web-frontend-v2 -p 8080:80 nginx:alpine >/dev/null
docker create --name admin-ui -p 8080:80 nginx:alpine >/dev/null
docker create --name nightly-job redis:7-alpine sleep 600 >/dev/null
docker ps -a
