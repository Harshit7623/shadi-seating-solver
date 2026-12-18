.PHONY: build-ApiFunction

build-ApiFunction:
	mkdir -p "$(ARTIFACTS_DIR)/backend/domain" "$(ARTIFACTS_DIR)/backend/api_lambda"
	cp backend/__init__.py "$(ARTIFACTS_DIR)/backend/"
	cp backend/domain/*.py "$(ARTIFACTS_DIR)/backend/domain/"
	cp backend/api_lambda/*.py "$(ARTIFACTS_DIR)/backend/api_lambda/"
	python3.12 -m pip install --no-cache-dir --quiet -r requirements.txt --target "$(ARTIFACTS_DIR)"
