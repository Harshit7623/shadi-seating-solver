FROM public.ecr.aws/lambda/python:3.12

COPY requirements-solver.txt ${LAMBDA_TASK_ROOT}/
RUN pip install --no-cache-dir -r ${LAMBDA_TASK_ROOT}/requirements-solver.txt

COPY backend/__init__.py ${LAMBDA_TASK_ROOT}/backend/__init__.py
COPY backend/domain ${LAMBDA_TASK_ROOT}/backend/domain
COPY backend/api_lambda ${LAMBDA_TASK_ROOT}/backend/api_lambda
COPY backend/solver_lambda ${LAMBDA_TASK_ROOT}/backend/solver_lambda

CMD ["backend.solver_lambda.handler.handler"]
