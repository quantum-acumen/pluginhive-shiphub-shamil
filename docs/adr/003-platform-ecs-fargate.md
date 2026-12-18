# WHY ECS FARGATE

### Iaas: Infrastructure as a service - provides hardware confiquration, we get full controll of our serives here. we controll os, runtime, app everything.

### Caas: Containers as a service - provides underlying Vms, networks and orchestration.

### Paas: Platform as a service - provides servers, oss runtime, scaling etc. we run our application code direclty there.

### Faas: Function as a service - provides everything to run a individual fn.

### Saas: Softeware as a serevice - they provide the software itself, we just login and  use it.


**Status:** Accepted, 2026-12-17.

## Context
We have to deploy our project: 3 services (api, tracking-api, carrier), 3 workers and 3 one-off migration tasks, all already containerised and observable locally.

## Decision
ECS on Fargate.

## Reason
ShipHub needs to run containerized services (API, background workers, and search sync jobs) without dedicating engineering time to cluster administration. 

## Consequences
**Positive**
- **Zero control-plane or node management:** With EKS, we must manage Kubernetes control-plane upgrades, worker node EC2 instances, AMI patching, and cluster autoscalers. Fargate runs containers serverlessly—we only define CPU, memory, and task definitions.
- **Lower baseline cost at current scale:** EKS charges a fixed ~$73/month ($0.10/hour) per cluster just for the control plane before running a single container, plus idle EC2 node capacity. ECS has no cluster management fee, and Fargate bills strictly per second of vCPU and memory used by running tasks.
- **Faster setup and simpler IAM/networking:** ECS integrates natively with AWS IAM task roles, ALB target groups, CloudWatch logs, and Secrets Manager without needing Kubernetes-specific abstractions (IRSA, ingress controllers, Helm charts, or RBAC manifests).
- **No multi-cloud requirement:** ShipHub runs entirely on AWS (SQS, RDS/databases, Secrets Manager), so Kubernetes portability adds complexity without delivering immediate value.

**Negative**
- Tightly coupled to AWS; migrating to another cloud provider later would require rewriting task definitions into Kubernetes manifests or another format.
- Slightly higher per-vCPU/RAM unit cost than reserved EC2 worker nodes at very high, steady 24/7 traffic (can be mitigated later by switching the ECS capacity provider from Fargate to EC2 without changing the application).

## Cost
Prices are for `ap-southeast-2`, to be checked in the AWS Pricing Calculator before Day 41.

| | Per hour | Per class day (8 h) | Per month (730 h) |
|---|---|---|---|
| 6 Fargate tasks + 8 public IPv4 + ALB + RDS `db.t4g.micro` | ≈ $0.198 | **≈ $1.60** (≈ $4.75 if left running 24 h) | **≈ $150** always on / **≈ $56** on 20 class days |

Alternatives: EKS would add $73/month for its control plane; a NAT gateway would add $43/month, so the tasks use public subnets.

## What would change the decision
- More than about 15–20 services, or a need for Kubernetes tooling → EKS.
- Steady busy load → ECS on EC2 capacity.
- A budget under about $30/month → one VM with Docker Compose.


